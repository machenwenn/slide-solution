import { randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { contentDataFromGraphic, contentGraphic } from "../packages/shared/src/index.ts";

const base = process.env.BASE_URL;
const databaseUrl = process.env.DATABASE_URL;
const storageRoot = process.env.MEDIA_STORAGE_DIR;
const transactionLog = process.env.BENCH_TRANSACTION_LOG;
const label = process.env.BENCH_LABEL ?? "current";
const repetitions = Number(process.env.BENCH_REPETITIONS ?? 5);
const counts = (process.env.BENCH_COUNTS ?? "10,100,500").split(",").map(Number);
const modes = (process.env.BENCH_MODES ?? "none,repeated,distinct").split(",");
const editingEnabled = process.env.BENCH_EDITING !== "0";
if (!base || !databaseUrl || !storageRoot || !transactionLog) {
  throw new Error("BASE_URL, DATABASE_URL, MEDIA_STORAGE_DIR and BENCH_TRANSACTION_LOG are required");
}
if (!isAbsolute(storageRoot) || !Number.isInteger(repetitions) || repetitions < 1) {
  throw new Error("MEDIA_STORAGE_DIR must be absolute and BENCH_REPETITIONS must be positive");
}
if (counts.some((count) => !Number.isInteger(count) || count < 1) ||
  modes.some((mode) => !["none", "repeated", "distinct"].includes(mode))) {
  throw new Error("Invalid benchmark counts or modes");
}

const prisma = new PrismaClient();
const email = `media-scale-${label}-${Date.now()}@example.test`;
const deckIds = [];
const mediaIds = [];
let browser;

async function trpc(path, input, cookie) {
  const response = await fetch(`${base}/api/trpc/${path}?batch=1`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ "0": { json: input } }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(body?.[0]?.error ?? body));
  return body?.[0]?.result?.data?.json;
}

async function cookieHeader(page) {
  const cookies = await page.context().cookies();
  return cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
}

async function waitForDeck(page, count) {
  await expect(page.locator("[data-slide-row]")).toHaveCount(count, { timeout: 120_000 });
  await expect(page.getByText("All changes saved").first()).toBeVisible({ timeout: 120_000 });
}

function graphicData(index, assetId) {
  const graphic = contentGraphic.createGraphicPreset("text-image", {
    labels: {
      title: `Graphic ${index + 1}`,
      subtitle: `Graphic body ${index + 1} é和 😀`,
      text: `Body ${index + 1}`,
      imageAlt: "Benchmark image",
    },
    createId: (role) => `${role}-bench-${index}`,
  });
  const elements = Object.fromEntries(Object.entries(graphic.elements).map(([id, element]) => [
    id,
    element.kind === "image" ? { ...element, assetId } : element,
  ]));
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(
    contentGraphic.validateGraphic({ ...graphic, elements }),
  ));
}

async function createMedia(ownerId, count, bytes) {
  const ids = Array.from({ length: count }, () => `bench-${randomUUID()}`);
  await prisma.media.createMany({
    data: ids.map((id) => ({
      id,
      path: id,
      storageKey: id,
      mime: "image/png",
      size: bytes.length,
      width: 375,
      height: 812,
      state: "ready",
      ownerId,
    })),
  });
  mediaIds.push(...ids);
  for (const id of ids) {
    await writeFile(join(storageRoot, id), bytes, { mode: 0o600 });
  }
  return ids;
}

async function createFixture(cookie, ownerId, count, mode, bytes) {
  const deck = await trpc("decks.create", { title: `Media scale ${label} ${mode} ${count}` }, cookie);
  deckIds.push(deck.id);
  const assetIds = mode === "none"
    ? []
    : await createMedia(ownerId, mode === "repeated" ? 1 : count, bytes);
  const fixtures = Array.from({ length: count }, (_, index) => {
    const assetId = mode === "none" ? null : mode === "repeated" ? assetIds[0] : assetIds[index];
    const data = graphicData(index, assetId ?? null);
    const image = Object.values(data.graphic.elements).find((element) => element.kind === "image");
    return {
      id: `bench-${randomUUID()}-${index}`,
      deckId: deck.id,
      position: index,
      type: "content",
      data,
      assetId: assetId ?? null,
      elementId: image?.id ?? null,
      timerSeconds: null,
      speakerNotes: null,
      version: 0,
    };
  });
  await prisma.slide.createMany({
    data: fixtures.map((fixture) => ({
      id: fixture.id,
      deckId: fixture.deckId,
      position: fixture.position,
      type: fixture.type,
      data: fixture.data,
      timerSeconds: fixture.timerSeconds,
      speakerNotes: fixture.speakerNotes,
      version: fixture.version,
      imageId: null,
    })),
  });
  await prisma.slideMediaReference.createMany({
    data: fixtures.flatMap((fixture) => fixture.assetId && fixture.elementId ? [{
      slideId: fixture.id,
      elementId: fixture.elementId,
      mediaId: fixture.assetId,
    }] : []),
  });
  return deck;
}

async function measureEditing(page) {
  const input = page.locator("[data-graphic-text-input^='title-']");
  await page.locator("[data-gesture-id^='title-']").dblclick();
  await expect(input).toBeVisible();
  let saves = 0;
  const countSave = (request) => {
    if (request.url().includes("decks.updateSlide")) saves += 1;
  };
  page.on("request", countSave);
  const typingStarted = performance.now();
  const typingSave = page.waitForResponse((response) =>
    response.url().includes("decks.updateSlide") && response.ok(),
  );
  await input.pressSequentially("ABCDEFGHIJKL", { delay: 20 });
  const typingMs = performance.now() - typingStarted;
  await (await typingSave).finished();
  const typingSaveRequests = saves;

  await page.locator("[data-graphic-object-selector]").selectOption({ label: "Title" });
  const gesture = page.locator("[data-gesture-id^='title-']");
  const box = await gesture.boundingBox();
  if (!box) throw new Error("Missing benchmark gesture");
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  saves = 0;
  const movementStarted = performance.now();
  const movementSave = page.waitForResponse((response) =>
    response.url().includes("decks.updateSlide") && response.ok(),
  );
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 40, start.y + 30, { steps: 8 });
  await page.mouse.up();
  await (await movementSave).finished();
  const movementMs = performance.now() - movementStarted;
  const movementSaveRequests = saves;
  page.off("request", countSave);
  if (typingSaveRequests !== 1 || movementSaveRequests !== 1) {
    throw new Error(`Unexpected editing saves: typing=${typingSaveRequests}, movement=${movementSaveRequests}`);
  }
  return { typingMs, typingSaveRequests, movementMs, movementSaveRequests };
}

async function measurePresent(page, deckId, count) {
  await page.goto(`/presentations/${deckId}`);
  await waitForDeck(page, count);
  const requestPromise = page.waitForRequest((request) =>
    request.url().includes("sessions.create") && request.method() === "POST",
  );
  const responsePromise = page.waitForResponse((response) =>
    response.url().includes("sessions.create") && response.request().method() === "POST",
  );
  const clickStarted = performance.now();
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await requestPromise;
  const requestStarted = performance.now();
  const response = await responsePromise;
  if (!response.ok()) throw new Error(`sessions.create returned ${response.status()}`);
  await response.finished();
  const responseFinished = performance.now();
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeVisible({ timeout: 120_000 });
  const navigationFinished = performance.now();
  return {
    clientPreparationMs: requestStarted - clickStarted,
    sessionCreateMs: responseFinished - requestStarted,
    hostNavigationMs: navigationFinished - responseFinished,
    totalMs: navigationFinished - clickStarted,
  };
}

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const medianMs = sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
  return { medianMs, maxMs: sorted.at(-1), values };
}

async function transactionRecords() {
  const content = await readFile(transactionLog, "utf8");
  const records = new Map();
  for (const line of content.split("\n")) {
    if (!line.startsWith("BENCH_TRANSACTION ")) continue;
    const record = JSON.parse(line.slice("BENCH_TRANSACTION ".length));
    const entries = records.get(record.deckId) ?? [];
    entries.push(record.transactionMs);
    records.set(record.deckId, entries);
  }
  return records;
}

try {
  const fixtureBytes = await readFile("e2e/visual/visual.spec.ts-snapshots/login-phone-chromium-linux.png");
  browser = await chromium.launch({ headless: true });
  const host = await (await browser.newContext({
    baseURL: base,
    viewport: { width: 1280, height: 720 },
  })).newPage();
  await host.goto("/register");
  await host.getByPlaceholder("Email").fill(email);
  await host.getByPlaceholder(/Password/).fill("sup3r-secret");
  await host.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(host).toHaveURL(/\/profile$/);
  const cookie = await cookieHeader(host);
  const owner = await prisma.user.findUniqueOrThrow({ where: { email } });
  const results = [];

  for (const mode of modes) {
    for (const count of counts) {
      const deck = await createFixture(cookie, owner.id, count, mode, fixtureBytes);
      await host.goto(`/presentations/${deck.id}`);
      await waitForDeck(host, count);
      const editing = editingEnabled ? await measureEditing(host) : null;
      const timings = [];
      for (let attempt = 0; attempt < repetitions; attempt += 1) {
        timings.push(await measurePresent(host, deck.id, count));
      }
      const transactions = (await transactionRecords()).get(deck.id) ?? [];
      if (transactions.length !== repetitions) {
        throw new Error(`Expected ${repetitions} transaction records for ${deck.id}, got ${transactions.length}`);
      }
      const result = {
        label,
        mode,
        count,
        repetitions,
        deckId: deck.id,
        editing,
        clientPreparation: summarize(timings.map((timing) => timing.clientPreparationMs)),
        sessionCreate: summarize(timings.map((timing) => timing.sessionCreateMs)),
        transaction: summarize(transactions),
        hostNavigation: summarize(timings.map((timing) => timing.hostNavigationMs)),
        total: summarize(timings.map((timing) => timing.totalMs)),
      };
      results.push(result);
      console.log(JSON.stringify(result));
      await prisma.gameSession.deleteMany({ where: { deckId: deck.id } });
    }
  }

  if (process.env.BENCH_OUTPUT) {
    await writeFile(process.env.BENCH_OUTPUT, `${JSON.stringify({
      environment: {
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        repetitions,
      },
      results,
    }, null, 2)}\n`);
  }
} finally {
  if (browser) await browser.close();
  await prisma.gameSession.deleteMany({ where: { deckId: { in: deckIds } } });
  await prisma.deck.deleteMany({ where: { id: { in: deckIds } } });
  await prisma.media.deleteMany({ where: { id: { in: mediaIds } } });
  await Promise.all(mediaIds.map((id) => rm(join(storageRoot, id), { force: true })));
  await prisma.user.deleteMany({ where: { email } });
  await prisma.$disconnect();
}
