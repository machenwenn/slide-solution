import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { cpus, totalmem, platform, release } from "node:os";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { chromium, expect } from "@playwright/test";
import React from "../apps/web/node_modules/react/index.js";
import { renderToStaticMarkup } from "../apps/web/node_modules/react-dom/server.node.js";
import { ContentGraphicRenderer } from "../apps/web/src/components/content-graphic/render/ContentGraphicRenderer.tsx";
import { animatedGif, solidFrame } from "../apps/web/src/server/media/testing/gif-fixtures.ts";
import { contentDataFromGraphic, contentGraphic } from "../packages/shared/src/index.ts";
import {
  COMPOSITION_SCENARIOS,
  STRESS_SIZES,
  assertLegalComposition,
  capacityDecision,
  createGraphicComposition,
  createSyntheticStressComposition,
  summarizeSamples,
} from "./graphic-composition-fixtures.mjs";
import { MediaReadBudget } from "./graphic-composition-media-budget.mjs";

const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const sharp = require("sharp");
const BASE = process.env.BASE_URL;
const LABEL = process.env.BENCH_LABEL ?? "current";
const REPETITIONS = Number(process.env.BENCH_REPETITIONS ?? 10);
const WARMUPS = Number(process.env.BENCH_WARMUPS ?? 3);
const SCENARIOS = (process.env.BENCH_SCENARIOS ?? COMPOSITION_SCENARIOS.join(",")).split(",").filter(Boolean);
const STRESS = (process.env.BENCH_STRESS ?? "").split(",").filter(Boolean).map(Number);
const NAVIGATION = (process.env.BENCH_NAVIGATION ?? "").split(",").filter(Boolean).map(Number);
const HISTORICAL_REPETITIONS = Number(process.env.BENCH_HISTORICAL_REPETITIONS ?? 2);
const VIEWPORT = (process.env.BENCH_VIEWPORT ?? "1500x900").split("x").map(Number);
const DENSITY = Number(process.env.BENCH_DENSITY ?? 1);
const MOBILE_VIEWPORT = process.env.BENCH_MOBILE === "1";
const SAVE_TIMEOUT = Number(process.env.BENCH_SAVE_TIMEOUT ?? 30_000);
const MEDIA_READ_LIMIT = Number(process.env.BENCH_MEDIA_READ_LIMIT ?? 100);
const VERIFY_DOCUMENT = process.env.BENCH_VERIFY_DOCUMENT !== "0";
const PROGRESS = process.env.BENCH_PROGRESS === "1";
const DEBUG_OUTPUT = process.env.BENCH_DEBUG_OUTPUT ? resolve(process.env.BENCH_DEBUG_OUTPUT) : null;

function git(args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

async function trpc(path, input, cookie) {
  const response = await fetch(`${BASE}/api/trpc/${path}?batch=1`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ "0": { json: input } }),
  });
  const setCookie = response.headers.get("set-cookie");
  const body = await response.json();
  const error = body?.[0]?.error?.json ?? body?.[0]?.error;
  if (!response.ok || error) throw new Error(`${path}: HTTP ${response.status} ${error?.code ?? "unknown"}`);
  return {
    data: body?.[0]?.result?.data?.json,
    cookie: setCookie ? setCookie.split(";")[0] : cookie,
  };
}

async function trpcQuery(path, input, cookie) {
  const parameters = encodeURIComponent(JSON.stringify({ "0": { json: input } }));
  const response = await fetch(`${BASE}/api/trpc/${path}?batch=1&input=${parameters}`, {
    headers: { ...(cookie ? { cookie } : {}) },
  });
  const body = await response.json();
  const error = body?.[0]?.error?.json ?? body?.[0]?.error;
  if (!response.ok || error) throw new Error(`${path}: HTTP ${response.status} ${error?.code ?? "unknown"}`);
  return body?.[0]?.result?.data?.json;
}

async function register() {
  const email = `composition-${LABEL}-${Date.now()}-${randomUUID()}@example.test`;
  const result = await trpc("auth.register", { email, password: "password123" });
  if (!result.cookie) throw new Error("Registration did not return a session cookie");
  return { email, cookie: result.cookie };
}

async function mediaBytes() {
  return {
    png: await solidFrame(96, 54, { r: 30, g: 90, b: 160, alpha: 1 }),
    webp: await sharp({ create: { width: 96, height: 54, channels: 4, background: { r: 80, g: 140, b: 90, alpha: 1 } } }).webp().toBuffer(),
    gif: await animatedGif(64, 32),
    large: await sharp({ create: { width: 1600, height: 900, channels: 4, background: { r: 120, g: 80, b: 160, alpha: 1 } } }).png().toBuffer(),
  };
}

async function importMedia(deckId, cookie, kind, bytes) {
  const mime = kind === "gif" ? "image/gif" : kind === "webp" ? "image/webp" : "image/png";
  const form = new FormData();
  form.set("deckId", deckId);
  form.set("operationKey", randomUUID());
  form.set("file", new Blob([bytes], { type: mime }), `composition-${kind}.${kind === "gif" ? "gif" : kind === "webp" ? "webp" : "png"}`);
  const response = await fetch(`${BASE}/api/media`, { method: "POST", headers: { cookie }, body: form });
  const body = await response.json();
  if (!response.ok || !body.assetId) throw new Error(`Media ${kind}: HTTP ${response.status}`);
  return { assetId: body.assetId, mime: body.mime, bytes: bytes.length };
}

async function settle(page) {
  await page.evaluate(() => new Promise((resolveFrame) => {
    requestAnimationFrame(() => requestAnimationFrame(resolveFrame));
  }));
}

async function timed(page, callback) {
  const started = performance.now();
  await callback();
  await settle(page);
  return performance.now() - started;
}

function mediaEndpoint(url) {
  const pathname = new URL(url).pathname;
  if (pathname === "/api/media/library") return "library";
  return /^\/api\/media\/[^/]+$/.test(pathname) ? "asset" : null;
}

function mediaPath(url) {
  return mediaEndpoint(url) ? new URL(url).pathname : null;
}

async function trackNetwork(page) {
  const state = {
    writes: 0,
    writeBytes: 0,
    writeResponses: {},
    writeRequestFailures: [],
    mediaRequests: 0,
    mediaBytes: 0,
    mediaRequestsTotal: 0,
    mediaBytesTotal: 0,
    mediaAssetRequestsTotal: 0,
    mediaLibraryRequestsTotal: 0,
    mediaGetRequestsTotal: 0,
    mediaHeadRequestsTotal: 0,
    mediaBudgetReadsTotal: 0,
    mediaAssetBudgetReadsTotal: 0,
    mediaLibraryBudgetReadsTotal: 0,
    mediaGetBudgetReadsTotal: 0,
    mediaHeadBudgetReadsTotal: 0,
    mediaBudgetWaitMs: 0,
    mediaReserveWaitMs: 0,
    mediaRateLimited: 0,
    mediaFailures: [],
    mediaRequestFailures: [],
  };
  const budget = new MediaReadBudget(MEDIA_READ_LIMIT);
  await page.route((url) => mediaEndpoint(url.href) !== null, async (route) => {
    const endpoint = mediaEndpoint(route.request().url());
    const method = route.request().method();
    state.mediaBudgetWaitMs += await budget.acquire();
    state.mediaBudgetReadsTotal += 1;
    if (endpoint === "asset") state.mediaAssetBudgetReadsTotal += 1;
    if (endpoint === "library") state.mediaLibraryBudgetReadsTotal += 1;
    if (method === "GET") state.mediaGetBudgetReadsTotal += 1;
    if (method === "HEAD") state.mediaHeadBudgetReadsTotal += 1;
    await route.continue();
  });
  page.on("request", (request) => {
    if (request.url().includes("decks.updateSlide")) {
      state.writes += 1;
      state.writeBytes += request.postDataBuffer()?.length ?? 0;
    }
    const endpoint = mediaEndpoint(request.url());
    if (endpoint) {
      state.mediaRequests += 1;
      state.mediaRequestsTotal += 1;
      if (endpoint === "asset") state.mediaAssetRequestsTotal += 1;
      if (endpoint === "library") state.mediaLibraryRequestsTotal += 1;
      if (request.method() === "GET") state.mediaGetRequestsTotal += 1;
      if (request.method() === "HEAD") state.mediaHeadRequestsTotal += 1;
    }
  });
  page.on("requestfailed", (request) => {
    if (request.url().includes("decks.updateSlide")) {
      state.writeRequestFailures.push({ error: request.failure()?.errorText ?? "unknown" });
    }
    const pathname = mediaPath(request.url());
    if (pathname) state.mediaRequestFailures.push({ pathname, error: request.failure()?.errorText ?? "unknown" });
  });
  page.on("response", (response) => {
    if (response.url().includes("decks.updateSlide")) {
      const status = String(response.status());
      state.writeResponses[status] = (state.writeResponses[status] ?? 0) + 1;
      return;
    }
    const pathname = mediaPath(response.url());
    if (!pathname) return;
    if (response.status() >= 400) state.mediaFailures.push({ pathname, status: response.status() });
    if (response.status() === 429) state.mediaRateLimited += 1;
    void response.body().then((body) => {
      state.mediaBytes += body.length;
      state.mediaBytesTotal += body.length;
    }).catch(() => undefined);
  });
  return {
    state,
    budget,
    reset() {
      state.writes = 0;
      state.writeBytes = 0;
      state.mediaRequests = 0;
      state.mediaBytes = 0;
      state.mediaBudgetWaitMs = 0;
    },
    snapshot() {
      return {
        ...state,
        mediaUnroutedRequestsTotal: Math.max(0, state.mediaRequestsTotal - state.mediaBudgetReadsTotal),
        writeResponses: { ...state.writeResponses },
        writeRequestFailures: [...state.writeRequestFailures],
        mediaFailures: [...state.mediaFailures],
        mediaRequestFailures: [...state.mediaRequestFailures],
      };
    },
  };
}

function assertMediaClean(network) {
  const snapshot = network.snapshot();
  if (snapshot.mediaBudgetReadsTotal !== snapshot.mediaRequestsTotal || snapshot.mediaUnroutedRequestsTotal !== 0) {
    throw new Error(`Media budget counted ${snapshot.mediaBudgetReadsTotal} of ${snapshot.mediaRequestsTotal} requests`);
  }
  if (snapshot.mediaRateLimited || snapshot.mediaFailures.length || snapshot.mediaRequestFailures.length) {
    throw new Error(`Media network failure: ${JSON.stringify({
      rateLimited: snapshot.mediaRateLimited,
      failures: snapshot.mediaFailures,
      requestFailures: snapshot.mediaRequestFailures,
    })}`);
  }
}

async function waitForSave(page) {
  const response = await page.waitForResponse((candidate) => {
    if (!candidate.url().includes("decks.updateSlide")) return false;
    if (!candidate.ok()) throw new Error(`Slide save returned HTTP ${candidate.status()}`);
    return true;
  }, { timeout: SAVE_TIMEOUT });
  await settle(page);
  return response;
}

async function newPage(browser, cookie) {
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: { width: VIEWPORT[0], height: VIEWPORT[1] },
    deviceScaleFactor: DENSITY,
    isMobile: MOBILE_VIEWPORT,
    hasTouch: MOBILE_VIEWPORT,
  });
  const [name, value] = cookie.split(";")[0].split("=");
  await context.addCookies([{ name, value, url: BASE }]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const network = await trackNetwork(page);
  return { context, page, network, errors };
}

async function openLayers(page) {
  const panel = page.locator("[data-graphic-layers-panel]:visible");
  if (await panel.count() > 0) return;
  let toggle = page.locator("[data-graphic-layers-toggle]:visible");
  if (await toggle.count() === 0 && MOBILE_VIEWPORT) {
    let properties = page.locator("[data-graphic-properties]:visible");
    if (await properties.count() === 0) {
      await page.locator("[data-gesture-id]:visible").last().tap();
      properties = page.locator("[data-graphic-properties]:visible");
    }
    await properties.tap();
    toggle = page.locator("[data-graphic-layers-toggle]:visible");
  }
  if (await toggle.count() === 0) throw new Error("Graphic Layers toggle is unavailable");
  if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
  await expect(page.locator("[data-graphic-layers-panel]:visible")).toBeVisible();
}

async function showPlan(page) {
  if (!MOBILE_VIEWPORT) return;
  const preview = page.getByRole("button", { name: "Preview", exact: true });
  if (await preview.count() > 0 && await preview.getAttribute("aria-pressed") !== "true") await preview.click();
  await expect(page.locator("[data-graphic-viewport='true']:visible")).toBeVisible();
}

async function selectIds(page, ids, openPanel = true) {
  if (openPanel) await openLayers(page);
  for (const [index, id] of ids.entries()) {
    const button = page.locator(`[data-graphic-layer-select='${id}']:visible`);
    await button.click({ modifiers: index > 0 ? ["Shift"] : [] });
  }
  if (await page.locator("[data-graphic-layers-panel]:visible").count() > 0) {
    await expect(page.locator("[data-graphic-layer-select][aria-pressed='true']")).toHaveCount(ids.length);
    for (const id of ids) {
      await expect(page.locator(`[data-graphic-layer-select='${id}']`)).toHaveAttribute("aria-pressed", "true");
    }
  } else {
    await expect(page.locator("[data-gesture-id][aria-pressed='true']")).toHaveCount(ids.length);
  }
}

function visibleId(graphic, candidates) {
  for (const id of [...candidates].reverse()) {
    const element = graphic.elements[id];
    if (!element) continue;
    const bounds = contentGraphic.graphicRotatedBounds(element.rect, element.rotation ?? 0);
    if (bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 1600 && bounds.y + bounds.height <= 900) return id;
  }
  throw new Error("No visible benchmark target");
}

async function planPoint(page, x, y) {
  const box = await page.locator("[data-graphic-viewport='true']:visible").first().boundingBox();
  if (!box) throw new Error("Graphic viewport missing");
  return {
    x: box.x + x * box.width / 1600,
    y: box.y + y * box.height / 900,
    scaleX: box.width / 1600,
    scaleY: box.height / 900,
  };
}

async function elementCenter(page, graphic, id) {
  const element = graphic.elements[id];
  const bounds = contentGraphic.graphicRotatedBounds(element.rect, element.rotation ?? 0);
  return planPoint(page, bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
}

async function visualErrorPx(page, id) {
  const target = await page.locator(`[data-gesture-id='${id}']:visible`).first().boundingBox();
  const object = await page.locator(`[data-element-id='${id}']:visible`).first().boundingBox();
  if (!target || !object) throw new Error(`Visual comparison target missing for ${id}`);
  return Math.max(
    Math.abs(target.x - object.x),
    Math.abs(target.y - object.y),
    Math.abs(target.width - object.width),
    Math.abs(target.height - object.height),
  );
}

async function memorySample(page) {
  return page.evaluate(() => {
    window.gc?.();
    return {
      heapBytes: performance.memory?.usedJSHeapSize ?? null,
      domNodes: document.getElementsByTagName("*").length,
      gestureOverlays: document.querySelectorAll("[data-gesture-id]").length,
    };
  });
}

async function storedGraphic(cookie, deckId, slideId) {
  const deck = await trpcQuery("decks.get", { id: deckId }, cookie);
  const slide = deck.slides.find((candidate) => candidate.id === slideId);
  if (!slide) throw new Error(`Stored benchmark slide ${slideId} is missing`);
  return slide.data.graphic;
}

async function captureDebug(page, network, errors, scenario, error, cookie, deckId, slideId) {
  if (!DEBUG_OUTPUT) return;
  await mkdir(DEBUG_OUTPUT, { recursive: true });
  const selectedGestureIds = await page.locator("[data-gesture-id][aria-pressed='true']").evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("data-gesture-id")),
  );
  const selectedLayerIds = await page.locator("[data-graphic-layer-select][aria-pressed='true']").evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("data-graphic-layer-select")),
  );
  const resizeHandles = await page.locator("[data-resize-handle]:visible").evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        handle: element.getAttribute("data-resize-handle"),
        owner: element.getAttribute("data-gesture-owner"),
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      };
    }),
  );
  const stored = await storedGraphic(cookie, deckId, slideId).catch((readError) => ({
    readError: readError instanceof Error ? readError.message : String(readError),
  }));
  await writeFile(resolve(DEBUG_OUTPUT, `${scenario}-error.json`), `${JSON.stringify({
    scenario,
    error: error instanceof Error ? error.message : String(error),
    pathname: new URL(page.url()).pathname,
    viewport: page.viewportSize(),
    selectedGestureIds,
    selectedLayerIds,
    resizeHandles,
    network: network.snapshot(),
    pageErrors: errors,
    stored,
  }, null, 2)}\n`);
  await page.screenshot({ path: resolve(DEBUG_OUTPUT, `${scenario}-error.png`), fullPage: true });
}

async function verifyDocument(cookie, deckId, slideId, expected, restored) {
  if (!VERIFY_DOCUMENT) return;
  const actual = await storedGraphic(cookie, deckId, slideId);
  const expectedGraphic = contentDataFromGraphic(expected).graphic;
  const matches = isDeepStrictEqual(actual, expectedGraphic);
  if (matches !== restored) {
    throw new Error(`Stored graphic ${restored ? "drifted after restoration" : "did not change after commit"} for ${slideId}`);
  }
}

async function historyButton(page, name) {
  const button = page.getByRole("button", { name, exact: true });
  await expect(button).toBeEnabled();
  return button;
}

async function undo(page) {
  const button = await historyButton(page, "Undo");
  const saved = waitForSave(page);
  const localMs = await timed(page, () => button.click());
  await saved;
  return localMs;
}

async function redo(page) {
  const button = await historyButton(page, "Redo");
  const saved = waitForSave(page);
  const localMs = await timed(page, () => button.click());
  await saved;
  return localMs;
}

async function undoRedo(page, verifyRestored) {
  const undoMs = await undo(page);
  const redoMs = await redo(page);
  await undo(page);
  await verifyRestored();
  await settle(page);
  return { undoMs, redoMs };
}

async function finishGesture(page, network, saved, verifyChanged, verifyRestored) {
  await saved;
  const committed = network.snapshot();
  if (committed.writes !== 1) throw new Error(`Pointer release emitted ${committed.writes} writes`);
  await verifyChanged();
  const history = await undoRedo(page, verifyRestored);
  return { committed, ...history };
}

async function moveSelected(page, graphic, ids, network, verifyChanged, verifyRestored) {
  const id = visibleId(graphic, ids);
  await selectIds(page, ids);
  await showPlan(page);
  const start = await elementCenter(page, graphic, id);
  const end = { x: start.x + 42 * start.scaleX, y: start.y + 28 * start.scaleY };
  const target = page.locator(`[data-gesture-id='${id}']:visible`).first();
  const beforeBox = await target.boundingBox();
  if (!beforeBox) throw new Error(`Move target missing for ${id}`);
  await page.mouse.move(start.x, start.y);
  network.reset();
  await page.mouse.down();
  const previewMs = await timed(page, () => page.mouse.move(end.x, end.y));
  const during = network.snapshot();
  if (during.writes !== 0) throw new Error(`Pointer move emitted ${during.writes} writes`);
  const afterBox = await target.boundingBox();
  if (!afterBox) throw new Error(`Move preview target missing for ${id}`);
  const previewDistance = Math.hypot(afterBox.x - beforeBox.x, afterBox.y - beforeBox.y);
  const errorPx = await visualErrorPx(page, id);
  if (PROGRESS) console.log(JSON.stringify({ id, previewDistance, start, end }));
  if (previewDistance < 1) {
    await page.mouse.up();
    throw new Error(`Pointer move produced no visual preview for ${id}`);
  }
  const saved = waitForSave(page);
  await page.mouse.up();
  const result = await finishGesture(page, network, saved, verifyChanged, verifyRestored);
  return { id, previewMs, errorPx, during, ...result };
}

async function resizeSelected(page, graphic, network, verifyChanged, verifyRestored) {
  const id = visibleId(graphic, graphic.elementOrder);
  await selectIds(page, [id]);
  await showPlan(page);
  const handle = page.locator(`[data-resize-handle='e'][data-gesture-owner='${id}']:visible`);
  const box = await handle.boundingBox();
  const target = page.locator(`[data-gesture-id='${id}']:visible`).first();
  const beforeBox = await target.boundingBox();
  if (!box || !beforeBox) throw new Error("Resize handle or target missing");
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  network.reset();
  await page.mouse.down();
  const previewMs = await timed(page, () => page.mouse.move(start.x + 28, start.y + 12, { steps: 3 }));
  if (network.snapshot().writes !== 0) throw new Error("Resize preview emitted a write");
  const afterBox = await target.boundingBox();
  if (!afterBox) throw new Error("Resize preview target missing");
  const previewDistance = Math.hypot(afterBox.width - beforeBox.width, afterBox.height - beforeBox.height);
  const errorPx = await visualErrorPx(page, id);
  if (previewDistance < 1) {
    await page.mouse.up();
    throw new Error(`Resize produced no visual preview for ${id}`);
  }
  const saved = waitForSave(page);
  await page.mouse.up();
  const result = await finishGesture(page, network, saved, verifyChanged, verifyRestored);
  return { id, previewMs, errorPx, ...result };
}

async function rotateSelected(page, graphic, network, verifyChanged, verifyRestored) {
  const id = visibleId(graphic, graphic.elementOrder);
  await selectIds(page, [id]);
  await showPlan(page);
  const handle = page.locator(`[data-rotation-handle='${id}']:visible`);
  const box = await handle.boundingBox();
  const target = page.locator(`[data-gesture-id='${id}']:visible`).first();
  const beforeBox = await target.boundingBox();
  if (!box || !beforeBox) throw new Error("Rotation handle or target missing");
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  network.reset();
  await page.mouse.down();
  const previewMs = await timed(page, () => page.mouse.move(start.x + 35, start.y + 20, { steps: 3 }));
  if (network.snapshot().writes !== 0) throw new Error("Rotation preview emitted a write");
  const afterBox = await target.boundingBox();
  if (!afterBox) throw new Error("Rotation preview target missing");
  const previewDistance = Math.hypot(afterBox.x - beforeBox.x, afterBox.y - beforeBox.y, afterBox.width - beforeBox.width, afterBox.height - beforeBox.height);
  const errorPx = await visualErrorPx(page, id);
  if (previewDistance < 1) {
    await page.mouse.up();
    throw new Error(`Rotation produced no visual preview for ${id}`);
  }
  const saved = waitForSave(page);
  await page.mouse.up();
  const result = await finishGesture(page, network, saved, verifyChanged, verifyRestored);
  return { id, previewMs, errorPx, ...result };
}

async function commandAction(page, graphic, network, kind, verifyChanged, verifyRestored) {
  const reorder = kind === "reorder";
  const ids = reorder ? [graphic.elementOrder.at(-2)] : graphic.elementOrder.slice(0, 3);
  await selectIds(page, ids);
  const button = reorder
    ? page.locator("[data-graphic-layer-command='forward']:visible")
    : page.locator("[data-graphic-align='left']:visible");
  await expect(button).toBeEnabled();
  network.reset();
  const saved = waitForSave(page);
  const previewMs = await timed(page, () => button.click());
  const result = await finishGesture(page, network, saved, verifyChanged, verifyRestored);
  await showPlan(page);
  const id = ids[0];
  const errorPx = await visualErrorPx(page, id);
  return { id, previewMs, errorPx, ...result };
}

async function frameDrag(page, graphic, network, verifyChanged, verifyRestored) {
  const id = visibleId(graphic, graphic.elementOrder);
  await selectIds(page, [id]);
  await showPlan(page);
  const start = await elementCenter(page, graphic, id);
  const end = { x: start.x + 90 * start.scaleX, y: start.y + 55 * start.scaleY };
  await page.mouse.move(start.x, start.y);
  network.reset();
  await page.mouse.down();
  await page.evaluate(() => {
    window.__compositionFrames = [];
    window.__compositionFrameRunning = true;
    let previous = null;
    const sample = (timestamp) => {
      if (previous !== null) window.__compositionFrames.push(timestamp - previous);
      previous = timestamp;
      if (window.__compositionFrameRunning) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  for (let step = 1; step <= 60; step += 1) {
    await page.mouse.move(start.x + (end.x - start.x) * step / 60, start.y + (end.y - start.y) * step / 60);
    await page.waitForTimeout(5000 / 60);
  }
  const during = network.snapshot();
  if (during.writes !== 0) throw new Error(`Frame drag emitted ${during.writes} writes`);
  const intervals = await page.evaluate(() => {
    window.__compositionFrameRunning = false;
    return window.__compositionFrames;
  });
  const saved = waitForSave(page);
  await page.mouse.up();
  const result = await finishGesture(page, network, saved, verifyChanged, verifyRestored);
  return { intervals, during, committed: result.committed };
}

async function waitForGraphic(page, objects, images) {
  await expect(page.locator("[data-graphic-viewport='true']:visible")).toBeVisible({ timeout: 120_000 });
  await expect(page.locator("[data-gesture-id]")).toHaveCount(objects, { timeout: 120_000 });
  if (images === 0) return;
  await page.waitForFunction(() => {
    const image = document.querySelector("[data-element-id] img");
    return image?.complete && image.naturalWidth > 0;
  }, null, { timeout: 120_000, polling: "raf" });
}

async function waitForMedia(page, images) {
  if (images === 0) return;
  await page.waitForFunction((expected) => {
    const states = Array.from(document.querySelectorAll("[data-media-state]")).map((element) => element.getAttribute("data-media-state"));
    if (states.includes("error")) throw new Error("Graphic media entered the error state");
    return states.filter((state) => state === "ready").length === expected;
  }, images, { timeout: 120_000, polling: "raf" });
  await page.locator("[data-element-id] img").evaluateAll((elements) => Promise.all(elements.map((image) => image.decode())));
}

async function loadPage(page, deckId, objects, images, network, mediaReserve, cold) {
  network.reset();
  const reserveWaitMs = await network.budget.reserve(mediaReserve);
  network.state.mediaReserveWaitMs += reserveWaitMs;
  const started = performance.now();
  if (cold) await page.goto(`/presentations/${deckId}`);
  else await page.reload({ waitUntil: "domcontentloaded" });
  await waitForGraphic(page, objects, images);
  const mediaFirstFrameMs = images > 0 ? performance.now() - started : null;
  await waitForMedia(page, images);
  const mediaDecodedMs = images > 0 ? performance.now() - started : null;
  await settle(page);
  const initialStableMs = performance.now() - started;
  if (network.state.mediaBudgetWaitMs > 0) throw new Error(`Media budget waited ${network.state.mediaBudgetWaitMs} ms inside a timed load`);
  assertMediaClean(network);
  return { initialStableMs, mediaFirstFrameMs, mediaDecodedMs, mediaRetries: 0, reserveWaitMs };
}

async function measureLifecycle(page, cookie, slideId, secondSlideId, network, deckIds) {
  const gridOpen = [];
  const gridClose = [];
  for (let index = 0; index < 10; index += 1) {
    network.reset();
    gridOpen.push(await timed(page, async () => {
      await page.getByRole("button", { name: "Grid view", exact: true }).click();
      await expect(page.locator("[data-grid-overlay]:visible")).toBeVisible();
    }));
    gridClose.push(await timed(page, async () => {
      await page.getByRole("button", { name: "Close grid view", exact: true }).click();
      await expect(page.locator("[data-grid-overlay]:visible")).toHaveCount(0);
    }));
    if (network.snapshot().writes !== 0) throw new Error("Grid navigation emitted a document write");
  }
  const transitions = [];
  for (let index = 0; index < 50; index += 1) {
    const target = index % 2 === 0 ? secondSlideId : slideId;
    network.reset();
    transitions.push(await timed(page, async () => {
      const row = page.locator(`[data-slide-row='${target}']:visible`);
      await row.click();
      await expect(row).toHaveAttribute("aria-current", "true");
    }));
    if (network.snapshot().writes !== 0) throw new Error("Slide navigation emitted a document write");
  }
  const cycles = [];
  for (let index = 0; index < 20; index += 1) {
    const created = await trpc("decks.create", { title: `Cycle ${LABEL.slice(0, 12)} ${index} ${randomUUID().slice(0, 8)}`.slice(0, 50) }, cookie);
    const temporaryId = created.data.id;
    deckIds.push(temporaryId);
    await trpc("decks.addSlide", { id: temporaryId, type: "content", structureVersion: 0, operationKey: randomUUID() }, cookie);
    const loadMs = await timed(page, async () => {
      await page.goto(`/presentations/${temporaryId}`);
      await expect(page.locator("[data-slide-row]:visible")).toHaveCount(1);
    });
    const mounted = await memorySample(page);
    const deleteMs = await timed(page, () => trpc("decks.delete", { id: temporaryId }, cookie));
    await page.goto("/presentations");
    await expect(page).toHaveURL(/\/presentations$/);
    const released = await memorySample(page);
    cycles.push({ cycle: index, loadMs, deleteMs, apiMutations: 2, mounted, released });
  }
  return {
    gridOpenMs: summarizeSamples(gridOpen),
    gridCloseMs: summarizeSamples(gridClose),
    slideTransitionMs: summarizeSamples(transitions),
    navigationWrites: network.snapshot(),
    creationCycles: {
      cycles: cycles.length,
      loadMs: summarizeSamples(cycles.map((cycle) => cycle.loadMs)),
      deleteMs: summarizeSamples(cycles.map((cycle) => cycle.deleteMs)),
      mountedHeapBytes: summarizeSamples(cycles.map((cycle) => cycle.mounted.heapBytes)),
      releasedHeapBytes: summarizeSamples(cycles.map((cycle) => cycle.released.heapBytes)),
      mountedDomNodes: summarizeSamples(cycles.map((cycle) => cycle.mounted.domNodes)),
      releasedDomNodes: summarizeSamples(cycles.map((cycle) => cycle.released.domNodes)),
      samples: cycles,
    },
  };
}

async function measureScenario(browser, cookie, scenario, assets, deckId, slideId, secondSlideId, deckIds) {
  const graphic = createGraphicComposition(scenario, assets);
  const fixture = assertLegalComposition(graphic, Object.keys(graphic.elements).length);
  const images = Object.values(graphic.elements).filter((element) => element.kind === "image").length;
  const uniqueAssets = new Set(Object.values(graphic.elements).filter((element) => element.kind === "image").map((element) => element.assetId)).size;
  const mediaReserve = Math.max(8, Math.min(20, uniqueAssets * 4 + 4));
  const { context, page, network, errors } = await newPage(browser, cookie);
  try {
    const cold = await loadPage(page, deckId, fixture.objects, images, network, mediaReserve, true);
    for (let index = 0; index < WARMUPS; index += 1) {
      if (PROGRESS) console.log(JSON.stringify({ scenario, action: "warmup", repetition: index + 1 }));
      await loadPage(page, deckId, fixture.objects, images, network, mediaReserve, false);
    }
    const loads = [];
    for (let index = 0; index < REPETITIONS; index += 1) {
      if (PROGRESS) console.log(JSON.stringify({ scenario, action: "load", repetition: index + 1 }));
      loads.push(await loadPage(page, deckId, fixture.objects, images, network, mediaReserve, false));
    }
    await page.evaluate(() => {
      window.__compositionLongTasks = [];
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.__compositionLongTasks.push({ duration: entry.duration, startTime: entry.startTime });
      }).observe({ entryTypes: ["longtask"] });
    });
    const verifyChanged = () => verifyDocument(cookie, deckId, slideId, graphic, false);
    const verifyRestored = () => verifyDocument(cookie, deckId, slideId, graphic, true);
    await verifyRestored();
    const actions = {
      selectionMs: [], selectSixteenMs: [], movePreviewMs: [], groupMovePreviewMs: [],
      resizePreviewMs: [], rotationPreviewMs: [], layerPreviewMs: [], alignPreviewMs: [],
      undoLocalMs: [], redoLocalMs: [], visualErrorPx: [], writeBytes: [],
    };
    const memory = [];
    const targetId = visibleId(graphic, graphic.elementOrder);
    const collect = (result, previewKey) => {
      actions[previewKey].push(result.previewMs);
      actions.undoLocalMs.push(result.undoMs);
      actions.redoLocalMs.push(result.redoMs);
      actions.visualErrorPx.push(result.errorPx);
      actions.writeBytes.push(result.committed.writeBytes);
    };
    for (let index = 0; index < REPETITIONS; index += 1) {
      if (PROGRESS) console.log(JSON.stringify({ scenario, repetition: index + 1, action: "selection" }));
      await openLayers(page);
      actions.selectionMs.push(await timed(page, () => selectIds(page, [targetId], false)));
      await showPlan(page);
      actions.visualErrorPx.push(await visualErrorPx(page, targetId));
      if (PROGRESS) console.log(JSON.stringify({ scenario, repetition: index + 1, action: "move" }));
      collect(await moveSelected(page, graphic, [targetId], network, verifyChanged, verifyRestored), "movePreviewMs");
      if (fixture.objects >= 16) {
        const ids = graphic.elementOrder.slice(-16);
        await openLayers(page);
        actions.selectSixteenMs.push(await timed(page, () => selectIds(page, ids, false)));
        collect(await moveSelected(page, graphic, ids, network, verifyChanged, verifyRestored), "groupMovePreviewMs");
      }
      collect(await resizeSelected(page, graphic, network, verifyChanged, verifyRestored), "resizePreviewMs");
      collect(await rotateSelected(page, graphic, network, verifyChanged, verifyRestored), "rotationPreviewMs");
      collect(await commandAction(page, graphic, network, "reorder", verifyChanged, verifyRestored), "layerPreviewMs");
      collect(await commandAction(page, graphic, network, "align", verifyChanged, verifyRestored), "alignPreviewMs");
      memory.push(await memorySample(page));
      if (PROGRESS) console.log(JSON.stringify({ scenario, repetition: index + 1, action: "repetition-complete" }));
    }
    const drag = await frameDrag(page, graphic, network, verifyChanged, verifyRestored);
    const longTaskSamples = await page.evaluate(() => window.__compositionLongTasks);
    const lifecycle = process.env.BENCH_LIFECYCLE === "1" && !MOBILE_VIEWPORT
      ? await measureLifecycle(page, cookie, slideId, secondSlideId, network, deckIds)
      : null;
    assertMediaClean(network);
    return {
      scenario,
      fixture,
      input: MOBILE_VIEWPORT ? "mobile-viewport-mouse-emulation" : "desktop-mouse",
      cold,
      loads: {
        initialStableMs: summarizeSamples(loads.map((entry) => entry.initialStableMs)),
        mediaFirstFrameMs: summarizeSamples(loads.map((entry) => entry.mediaFirstFrameMs).filter((value) => value !== null)),
        mediaDecodedMs: summarizeSamples(loads.map((entry) => entry.mediaDecodedMs).filter((value) => value !== null)),
        mediaRetries: summarizeSamples(loads.map((entry) => entry.mediaRetries)),
      },
      actions: Object.fromEntries(Object.entries(actions).map(([key, values]) => [key, summarizeSamples(values)])),
      frameDrag: {
        intervals: summarizeSamples(drag.intervals),
        during: drag.during,
        committed: drag.committed,
      },
      memory: {
        heapBytes: summarizeSamples(memory.map((sample) => sample.heapBytes)),
        domNodes: summarizeSamples(memory.map((sample) => sample.domNodes)),
        gestureOverlays: summarizeSamples(memory.map((sample) => sample.gestureOverlays)),
        samples: memory,
      },
      longTasks: {
        count: longTaskSamples.length,
        totalMs: longTaskSamples.reduce((total, entry) => total + entry.duration, 0),
        maxMs: longTaskSamples.length > 0 ? Math.max(...longTaskSamples.map((entry) => entry.duration)) : 0,
      },
      network: network.snapshot(),
      lifecycle,
      errors,
    };
  } catch (error) {
    await captureDebug(page, network, errors, scenario, error, cookie, deckId, slideId).catch((debugError) => {
      console.error(`Benchmark debug capture failed: ${debugError instanceof Error ? debugError.message : String(debugError)}`);
    });
    throw error;
  } finally {
    await context.close();
  }
}

async function measureNavigation(browser, cookie, sizes, deckIds) {
  const reports = [];
  for (const count of sizes) {
    const created = await trpc("decks.create", { title: `Navigation ${LABEL.slice(0, 10)} ${count} ${randomUUID().slice(0, 8)}`.slice(0, 50) }, cookie);
    const deckId = created.data.id;
    deckIds.push(deckId);
    const slideIds = [];
    for (let index = 0; index < count; index += 1) {
      const slide = await trpc("decks.addSlide", { id: deckId, type: "content", structureVersion: index, operationKey: randomUUID() }, cookie);
      slideIds.push(slide.data.id);
    }
    const { context, page, network, errors } = await newPage(browser, cookie);
    try {
      await page.goto(`/presentations/${deckId}`);
      await expect(page.locator("[data-slide-row]:visible")).toHaveCount(count, { timeout: 120_000 });
      const closed = [];
      for (let index = 0; index < 10; index += 1) {
        const id = slideIds[index % count];
        network.reset();
        closed.push(await timed(page, async () => {
          const row = page.locator(`[data-slide-row='${id}']:visible`);
          await row.click();
          await expect(row).toHaveAttribute("aria-current", "true");
        }));
      }
      const grid = [];
      for (let index = 0; index < 10; index += 1) {
        const id = slideIds[(index + 1) % count];
        await page.getByRole("button", { name: "Grid view", exact: true }).click();
        await expect(page.locator("[data-grid-overlay]:visible")).toBeVisible();
        network.reset();
        grid.push(await timed(page, async () => {
          await page.locator(`[data-grid-tile='${id}']:visible`).click();
          await expect(page.locator("[data-grid-overlay]:visible")).toHaveCount(0);
          await expect(page.locator(`[data-slide-row='${id}']:visible`)).toHaveAttribute("aria-current", "true");
        }));
      }
      if (network.snapshot().writes !== 0) throw new Error(`Navigation ${count} emitted a document write`);
      reports.push({ navigation: count, closed: summarizeSamples(closed), grid: summarizeSamples(grid), writes: network.snapshot().writes, errors });
    } finally {
      await context.close();
    }
  }
  return reports;
}

function presetData(preset, assetId) {
  const data = contentDataFromGraphic(contentGraphic.createGraphicPreset(preset, {
    labels: {
      title: `${preset} title`,
      subtitle: `${preset} subtitle`,
      text: `${preset} text`,
      quote: `${preset} quote`,
      attribution: `${preset} attribution`,
      imageAlt: `${preset} image`,
    },
    createId: (role) => `${preset}-${role}`,
  }));
  if (assetId) {
    for (const element of Object.values(data.graphic.elements)) {
      if (element.kind === "image") element.assetId = assetId;
    }
  }
  return data;
}

async function measureHistorical(browser, cookie, deckId, slideIds, expectedData) {
  const presets = [];
  for (const [index, preset] of ["title", "quote", "text-image"].entries()) {
    const { context, page, network } = await newPage(browser, cookie);
    try {
      const slideId = slideIds[index];
      await page.goto(`/presentations/${deckId}`);
      const row = page.locator(`[data-slide-row='${slideId}']:visible`);
      await row.click();
      await expect(row).toHaveAttribute("aria-current", "true");
      const gesture = page.locator("[data-gesture-id]:visible").first();
      await expect(gesture).toBeVisible({ timeout: 120_000 });
      const selection = [];
      const moves = [];
      const undos = [];
      const redos = [];
      for (let repetition = 0; repetition < HISTORICAL_REPETITIONS; repetition += 1) {
        selection.push(await timed(page, () => gesture.click()));
        const box = await gesture.boundingBox();
        if (!box) throw new Error(`Historical target missing for ${preset}`);
        const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        await page.mouse.move(start.x, start.y);
        network.reset();
        await page.mouse.down();
        moves.push(await timed(page, () => page.mouse.move(start.x + 24, start.y + 18, { steps: 3 })));
        if (network.snapshot().writes !== 0) throw new Error(`Historical ${preset} move emitted a write`);
        const saved = waitForSave(page);
        await page.mouse.up();
        await saved;
        if (network.snapshot().writes !== 1) throw new Error(`Historical ${preset} release did not commit once`);
        const undoMs = await undo(page);
        const redoMs = await redo(page);
        await undo(page);
        const deck = await trpcQuery("decks.get", { id: deckId }, cookie);
        const stored = deck.slides.find((slide) => slide.id === slideId);
        if (!isDeepStrictEqual(stored.data, expectedData[index])) throw new Error(`Historical ${preset} restoration drifted`);
        undos.push(undoMs);
        redos.push(redoMs);
      }
      presets.push({
        preset,
        selectionMs: summarizeSamples(selection),
        movePreviewMs: summarizeSamples(moves),
        undoLocalMs: summarizeSamples(undos),
        redoLocalMs: summarizeSamples(redos),
        selectSixteenMs: null,
        groupMovePreviewMs: null,
        resizePreviewMs: null,
        rotationPreviewMs: null,
        layerPreviewMs: null,
        alignPreviewMs: null,
      });
    } finally {
      await context.close();
    }
  }
  return { scope: "current-code-v1-reference", repetitions: HISTORICAL_REPETITIONS, presets };
}

async function measureStress() {
  const reports = [];
  for (const count of STRESS.filter((value) => STRESS_SIZES.includes(value))) {
    for (const variant of ["mixed", "text"]) {
      const graphic = createSyntheticStressComposition(count, variant);
      const samples = [];
      let htmlBytes = 0;
      for (let index = 0; index < 30; index += 1) {
        const started = performance.now();
        const html = renderToStaticMarkup(React.createElement(ContentGraphicRenderer, {
          document: graphic,
          resolveMedia: () => null,
          surface: "editor",
          viewport: { width: 1600, height: 900 },
          diagnostics: true,
        }));
        samples.push(performance.now() - started);
        htmlBytes = Buffer.byteLength(html, "utf8");
      }
      reports.push({
        count,
        variant,
        scope: "server-ssr-only",
        legalDocument: false,
        databaseWrites: 0,
        mediaRequests: 0,
        htmlBytes,
        renderMs: summarizeSamples(samples),
        limitations: [
          "No browser layout, paint, pointer input, or frame measurement",
          "No media decode, network, storage, snapshot, history, or realtime measurement",
          "Synthetic objects bypass the 32-object document validator only inside this local harness",
        ],
      });
    }
  }
  return reports;
}

function environment(browserVersion) {
  const processor = cpus()[0];
  return {
    sha: process.env.BENCH_BUILD_SHA ?? git(["rev-parse", "HEAD"]),
    branch: process.env.BENCH_BUILD_BRANCH ?? git(["branch", "--show-current"]),
    harnessSha: git(["rev-parse", "HEAD"]),
    harnessBranch: git(["branch", "--show-current"]),
    platform: `${platform()} ${release()}`,
    node: process.version,
    pnpm: execFileSync("pnpm", ["--version"], { encoding: "utf8" }).trim(),
    browser: `Chromium ${browserVersion}`,
    cpu: processor?.model ?? "unknown",
    cores: cpus().length,
    memoryBytes: totalmem(),
    viewport: { width: VIEWPORT[0], height: VIEWPORT[1], deviceScaleFactor: DENSITY },
    rendering: "headless production build; default Chromium graphics; no CPU throttling",
    power: "unknown in sandbox",
    cache: "cold first context load; warm reloads in the same context",
    input: MOBILE_VIEWPORT ? "mobile viewport emulation with mouse and localized taps; not physical touch hardware" : "desktop mouse emulation; not a physical device",
  };
}

function protocol() {
  return {
    warmups: WARMUPS,
    repetitions: REPETITIONS,
    timing: "Playwright wall time plus two requestAnimationFrame callbacks; includes automation overhead",
    frames: "Actual requestAnimationFrame intervals during one five-second pointer drag per scenario",
    history: "Undo and Redo are timed separately; a restoring Undo returns to the initial state and is not sampled",
    saveStabilization: "Two requestAnimationFrame callbacks after each save response, outside action timings",
    documentVerification: VERIFY_DOCUMENT ? "decks.get deep comparison after every commit and restoring Undo" : "not enabled",
    visual: "Maximum absolute target/object x, y, width, or height difference in CSS pixels",
    writes: "tRPC decks.updateSlide request count and POST body bytes; media requests counted separately",
    mediaReadPacing: `Sliding client budget of ${MEDIA_READ_LIMIT} reads per 60000 ms; reserves capacity before timed loads; any in-load wait or HTTP 429 invalidates the run`,
    mediaAccounting: "Every asset and library request event, including HEAD, must pass through the shared budget; unrouted events and HTTP 429 invalidate the run",
    stressScope: "server-ssr-only",
  };
}

async function writeCheckpoint(browser, scenarios) {
  if (!process.env.BENCH_OUTPUT) return;
  const output = resolve(process.env.BENCH_OUTPUT).replace(/\.json$/i, ".checkpoint.json");
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify({
    schemaVersion: 1,
    checkpoint: true,
    label: LABEL,
    generatedAt: new Date().toISOString(),
    environment: environment(browser.version()),
    protocol: protocol(),
    scenarios,
  }, null, 2)}\n`);
}

async function main() {
  if (!BASE || !process.env.DATABASE_URL) throw new Error("BASE_URL and DATABASE_URL are required");
  if (!Number.isInteger(REPETITIONS) || REPETITIONS < 1 || !Number.isInteger(WARMUPS) || WARMUPS < 0) {
    throw new Error("Invalid repetition or warm-up count");
  }
  if (!Number.isInteger(HISTORICAL_REPETITIONS) || HISTORICAL_REPETITIONS < 1) {
    throw new Error("Invalid historical repetition count");
  }
  if (!Number.isInteger(MEDIA_READ_LIMIT) || MEDIA_READ_LIMIT < 1 || MEDIA_READ_LIMIT > 120) {
    throw new Error("Invalid media read budget");
  }
  const prisma = new PrismaClient();
  const registration = await register();
  const deckIds = [];
  const mediaIds = [];
  let browser;
  let userId;
  try {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: registration.email } });
    userId = user.id;
    browser = await chromium.launch({ headless: true, args: ["--js-flags=--expose-gc"] });
    const bytes = await mediaBytes();
    const scenarios = [];
    for (const scenario of SCENARIOS) {
      const title = `C ${LABEL.slice(0, 12)} ${scenario} ${randomUUID().slice(0, 8)}`.slice(0, 50);
      const created = await trpc("decks.create", { title }, registration.cookie);
      const currentDeckId = created.data.id;
      deckIds.push(currentDeckId);
      const assets = {};
      for (const kind of ["png", "webp", "gif", "large"]) {
        const imported = await importMedia(currentDeckId, registration.cookie, kind, bytes[kind]);
        assets[kind] = imported.assetId;
        mediaIds.push(imported.assetId);
      }
      const graphic = createGraphicComposition(scenario, assets);
      const added = await trpc("decks.addSlide", {
        id: currentDeckId,
        type: "content",
        data: contentDataFromGraphic(graphic),
        imageId: null,
        structureVersion: 0,
        operationKey: randomUUID(),
      }, registration.cookie);
      const slideId = added.data.id;
      let secondSlideId = null;
      if (process.env.BENCH_LIFECYCLE === "1") {
        const second = await trpc("decks.addSlide", {
          id: currentDeckId,
          type: "content",
          data: contentDataFromGraphic(graphic),
          imageId: null,
          structureVersion: 1,
          operationKey: randomUUID(),
        }, registration.cookie);
        secondSlideId = second.data.id;
      }
      const measurement = await measureScenario(browser, registration.cookie, scenario, assets, currentDeckId, slideId, secondSlideId, deckIds);
      scenarios.push(measurement);
      console.log(JSON.stringify({ scenario, fixture: measurement.fixture, actions: measurement.actions, frames: measurement.frameDrag.intervals }));
      await writeCheckpoint(browser, scenarios);
    }
    let historical = null;
    if (process.env.BENCH_HISTORICAL === "1") {
      const created = await trpc("decks.create", { title: `Historical ${LABEL.slice(0, 10)} ${randomUUID().slice(0, 8)}`.slice(0, 50) }, registration.cookie);
      const deckId = created.data.id;
      deckIds.push(deckId);
      const imported = await importMedia(deckId, registration.cookie, "png", bytes.png);
      mediaIds.push(imported.assetId);
      const expectedData = ["title", "quote", "text-image"].map((preset) => presetData(preset, preset === "text-image" ? imported.assetId : null));
      const slideIds = [];
      for (const [index, data] of expectedData.entries()) {
        const added = await trpc("decks.addSlide", { id: deckId, type: "content", data, imageId: index === 2 ? imported.assetId : null, structureVersion: index, operationKey: randomUUID() }, registration.cookie);
        slideIds.push(added.data.id);
      }
      historical = await measureHistorical(browser, registration.cookie, deckId, slideIds, expectedData);
    }
    const navigation = NAVIGATION.length > 0 ? await measureNavigation(browser, registration.cookie, NAVIGATION, deckIds) : [];
    const stress = await measureStress();
    const report = {
      schemaVersion: 1,
      label: LABEL,
      generatedAt: new Date().toISOString(),
      environment: environment(browser.version()),
      protocol: protocol(),
      scenarios,
      historical,
      navigation,
      stress,
      decision: capacityDecision({
        comparable: process.env.BENCH_COMPARABLE === "1",
        functionalAcceptance: process.env.BENCH_FUNCTIONAL_ACCEPTANCE === "1",
        stressScope: "server-ssr-only",
      }),
    };
    if (process.env.BENCH_OUTPUT) {
      const output = resolve(process.env.BENCH_OUTPUT);
      await mkdir(dirname(output), { recursive: true });
      await writeFile(output, `${JSON.stringify(report, null, 2)}\n`);
    }
    console.log(JSON.stringify({ decision: report.decision, output: process.env.BENCH_OUTPUT ?? null }));
    if (scenarios.some((scenario) => scenario.errors.length > 0)) process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    await prisma.gameSession.deleteMany({ where: { deckId: { in: deckIds } } }).catch(() => undefined);
    await prisma.slideMediaReference.deleteMany({ where: { mediaId: { in: mediaIds } } }).catch(() => undefined);
    await prisma.structuralOperation.deleteMany({ where: { deckId: { in: deckIds } } }).catch(() => undefined);
    await prisma.deck.deleteMany({ where: { id: { in: deckIds } } }).catch(() => undefined);
    await prisma.media.deleteMany({ where: { id: { in: mediaIds } } }).catch(() => undefined);
    if (userId) await prisma.user.deleteMany({ where: { id: userId } }).catch(() => undefined);
    await prisma.$disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.includes("--help")) {
    console.log("Usage: BASE_URL=http://127.0.0.1:3002 DATABASE_URL=... node --import tsx scripts/bench-graphic-composition.mjs");
    console.log("Environment: BENCH_SCENARIOS, BENCH_STRESS=64,128,256, BENCH_NAVIGATION=10,100,500, BENCH_LIFECYCLE=1, BENCH_HISTORICAL=1, BENCH_HISTORICAL_REPETITIONS, BENCH_REPETITIONS, BENCH_WARMUPS, BENCH_VIEWPORT=1500x900, BENCH_DENSITY, BENCH_MOBILE=1, BENCH_MEDIA_READ_LIMIT=100, BENCH_BUILD_SHA, BENCH_BUILD_BRANCH, BENCH_VERIFY_DOCUMENT=1, BENCH_DEBUG_OUTPUT, BENCH_OUTPUT");
  } else {
    main().catch((error) => {
      console.error(error);
      process.exit(1);
    });
  }
}

export { measureStress, summarizeSamples };
