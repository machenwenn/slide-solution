import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, openSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { contentDataFromGraphic, contentGraphic } from "../packages/shared/src/index.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const port = 3104;
const base = `http://127.0.0.1:${port}`;
const databaseUrl = process.env.DATABASE_URL;
const mediaRoot = process.env.MEDIA_STORAGE_DIR;
if (!databaseUrl || !mediaRoot) throw new Error("DATABASE_URL and MEDIA_STORAGE_DIR are required");
const prisma = new PrismaClient();
const log = openSync("/tmp/media-readonly-server.log", "a");
let server;
let browser;
let ownerId;
let deckId;
let mediaId;
let storageKey;

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`ok - ${message}`);
}

async function startServer() {
  const env = {
    ...process.env,
    HOSTNAME: "127.0.0.1",
    PORT: String(port),
    DATABASE_URL: databaseUrl,
    SESSION_SECRET: "media-readonly-smoke-only",
    NEXT_PUBLIC_APP_URL: base,
    NEXT_PUBLIC_APP_NAME: "Media readonly smoke",
    AUTH_RATE_LIMIT_MAX: "100",
    CONTENT_WRITES_ENABLED: "false",
    MEDIA_API_ENABLED: "true",
    MEDIA_STORAGE_PERSISTENT: "true",
    MEDIA_STORAGE_DIR: mediaRoot,
  };
  delete env.REDIS_URL;
  const child = spawn("pnpm", ["--filter", "@slide-solution/web", "start"], {
    cwd: root,
    env,
    detached: true,
    stdio: ["ignore", log, log],
  });
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited with ${child.exitCode}`);
    try {
      const response = await fetch(`${base}/login`);
      if (response.ok) return child;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("Server did not become healthy");
}

async function stopServer(child) {
  if (!child?.pid || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  process.kill(-child.pid, "SIGTERM");
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
  if (child.exitCode === null) {
    process.kill(-child.pid, "SIGKILL");
    await exited;
  }
}

async function trpc(path, input, cookie, method = "POST") {
  const query = method === "GET"
    ? `?batch=1&input=${encodeURIComponent(JSON.stringify({ "0": { json: input } }))}`
    : "?batch=1";
  const response = await fetch(`${base}/api/trpc/${path}${query}`, {
    method,
    headers: {
      ...(method === "POST" ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
    },
    ...(method === "POST" ? { body: JSON.stringify({ "0": { json: input } }) } : {}),
  });
  const setCookie = response.headers.get("set-cookie");
  const body = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(body?.[0]?.error ?? body));
  return {
    data: body?.[0]?.result?.data?.json ?? null,
    cookie: setCookie ? setCookie.split(";")[0] : cookie,
  };
}

try {
  server = await startServer();
  const email = `media-readonly-${Date.now()}@example.test`;
  let result = await trpc("auth.register", { email, password: "password123" });
  const cookie = result.cookie;
  const owner = await prisma.user.findUniqueOrThrow({ where: { email } });
  ownerId = owner.id;
  result = await trpc("decks.create", { title: "Readonly media smoke" }, cookie);
  deckId = result.data?.id;
  check(Boolean(deckId), "deck creation remains available");
  const fixture = await prisma.slide.create({
    data: {
      id: randomUUID(),
      deckId,
      position: 0,
      type: "content",
      data: { type: "content", title: "Existing graphic", body: "Read only" },
      imageId: null,
      timerSeconds: null,
    },
  });
  const slideId = fixture.id;
  check(Boolean(slideId), "historical slide fixture created directly");

  const bytes = await readFile(join(
    root,
    "e2e/visual/visual.spec.ts-snapshots/login-phone-chromium-linux.png",
  ));
  const form = new FormData();
  form.set("deckId", deckId);
  form.set("operationKey", randomUUID());
  form.set("file", new Blob([bytes], { type: "image/png" }), "readonly.png");
  const imported = await fetch(`${base}/api/media`, { method: "POST", headers: { cookie }, body: form });
  const descriptor = await imported.json();
  check(imported.status === 201 && Boolean(descriptor.assetId), "media import remains independently enabled");
  mediaId = descriptor.assetId;
  const media = await prisma.media.findUniqueOrThrow({ where: { id: mediaId } });
  storageKey = media.storageKey;

  const historical = contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "Existing graphic", text: "Read only", imageAlt: "Existing image" },
    createId: (role) => `${role}-readonly`,
  });
  const graphic = contentGraphic.convertGraphicV1ToV2(historical);
  const imageEntry = Object.entries(graphic.elements).find(([, element]) => element.kind === "image");
  if (!imageEntry) throw new Error("Missing fixture image");
  const [imageElementId] = imageEntry;
  const elements = Object.fromEntries(Object.entries(graphic.elements).map(([id, element]) => [
    id,
    element.kind === "image" ? { ...element, assetId: mediaId } : element,
  ]));
  const data = contentDataFromGraphic({ ...graphic, elements });
  const before = await prisma.$transaction(async (tx) => {
    const updated = await tx.slide.update({
      where: { id: slideId },
      data: { data, imageId: null },
    });
    await tx.slideMediaReference.create({
      data: { slideId, elementId: imageElementId, mediaId },
    });
    return updated;
  });

  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ baseURL: base });
  const separator = cookie.indexOf("=");
  await context.addCookies([{
    name: cookie.slice(0, separator),
    value: cookie.slice(separator + 1),
    url: base,
  }]);
  const page = await context.newPage();
  let writes = 0;
  let uploads = 0;
  page.on("request", (request) => {
    if (request.url().includes("decks.updateSlide")) writes += 1;
    if (new URL(request.url()).pathname === "/api/media" && request.method() === "POST") uploads += 1;
  });
  await page.goto(`/presentations/${deckId}`);
  const selector = page.locator("[data-graphic-object-selector]");
  await expect(selector).toBeEnabled();
  await selector.selectOption(imageElementId);
  await expect(page.locator("[data-import-image]")).toBeEnabled();
  await expect(page.locator("[data-image-alt]")).toBeDisabled();
  await expect(page.locator("[data-remove-image]")).toBeDisabled();
  await page.locator("[data-import-image]").click();
  const dialog = page.locator("[data-media-picker]");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("You can browse images, but editing is disabled.", { exact: true })).toBeVisible();
  await expect(dialog.locator("[data-upload-image]")).toBeDisabled();
  const listed = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/media/library" && response.ok(),
  );
  await page.getByRole("tab", { name: "My images", exact: true }).click();
  await listed;
  const card = page.locator(`[data-library-image='${mediaId}']`);
  await expect(card).toBeVisible();
  await expect(card.locator("button").first()).toBeDisabled();
  await expect.poll(() => card.locator("img").evaluate((image) => image.complete && image.naturalWidth > 0)).toBe(true);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  expect(writes).toBe(0);
  expect(uploads).toBe(0);
  const after = await prisma.slide.findUniqueOrThrow({ where: { id: slideId } });
  check(after.version === before.version && JSON.stringify(after.data) === JSON.stringify(before.data), "read-only selection and browsing create no document mutation");
  check(writes === 0 && uploads === 0, "read-only browsing creates no save or upload request");

  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(page).toHaveURL(/\/host\/\d{6}\?sessionId=[^&]+$/);
  check(true, "an existing graphic image remains launchable with writes disabled");
  console.log("Media readonly smoke passed");
} finally {
  if (browser) await browser.close();
  await stopServer(server);
  if (ownerId) await prisma.gameSession.deleteMany({ where: { hostId: ownerId } });
  if (mediaId) await prisma.media.deleteMany({ where: { id: mediaId } });
  if (deckId) await prisma.deck.deleteMany({ where: { id: deckId } });
  if (ownerId) {
    await prisma.mediaImportOperation.deleteMany({ where: { ownerId } });
    await prisma.user.deleteMany({ where: { id: ownerId } });
  }
  if (storageKey) await rm(join(mediaRoot, storageKey), { force: true });
  await prisma.$disconnect();
  closeSync(log);
}
