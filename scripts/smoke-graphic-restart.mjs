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
const port = 3102;
const base = `http://127.0.0.1:${port}`;
const databaseUrl = process.env.DATABASE_URL;
const mediaRoot = process.env.MEDIA_STORAGE_DIR;
if (!databaseUrl || !mediaRoot) throw new Error("DATABASE_URL and absolute MEDIA_STORAGE_DIR are required");
const prisma = new PrismaClient();
const log = openSync("/tmp/graphic-restart-server.log", "a");
let server;
let browser;
let deckId;
let sessionId;
let assetId;
let ownerEmail;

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
    SESSION_SECRET: "graphic-restart-smoke-only",
    NEXT_PUBLIC_APP_URL: base,
    NEXT_PUBLIC_APP_NAME: "Graphic restart smoke",
    AUTH_RATE_LIMIT_MAX: "100",
    CONTENT_WRITES_ENABLED: "true",
    MEDIA_API_ENABLED: "true",
    MEDIA_STORAGE_PERSISTENT: "true",
    MEDIA_STORAGE_DIR: mediaRoot,
  };
  delete env.REDIS_URL;
  delete env.E2E_NO_WEBSERVER;
  const child = spawn("pnpm", ["--filter", "@slide-solution/web", "start"], {
    cwd: root,
    env,
    detached: true,
    stdio: ["ignore", log, log],
  });
  for (let attempt = 0; attempt < 120; attempt++) {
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
  await Promise.race([
    exited,
    new Promise((resolve) => setTimeout(resolve, 5000)),
  ]);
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
  return {
    status: response.status,
    data: body?.[0]?.result?.data?.json ?? null,
    error: body?.[0]?.error?.json ?? null,
    cookie: setCookie ? setCookie.split(";")[0] : cookie,
  };
}

function presetData() {
  const historical = contentGraphic.createGraphicPreset("text-image", {
    labels: {
      title: "Restart frozen title",
      text: "Restart frozen body é和 😀",
      imageAlt: "Restart frozen image",
    },
    createId: (role) => `${role}-${randomUUID()}`,
  });
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(historical));
}

function withImage(data, id) {
  const next = structuredClone(data);
  for (const element of Object.values(next.graphic.elements)) {
    if (element.kind === "image") element.assetId = id;
  }
  return next;
}

async function readDeck(id, cookie) {
  const result = await trpc("decks.get", { id }, cookie, "GET");
  if (!result.data) throw new Error(JSON.stringify(result.error));
  return result.data;
}

async function importPhoto(id, cookie) {
  const bytes = await readFile(join(
    root,
    "e2e/visual/visual.spec.ts-snapshots/login-phone-chromium-linux.png",
  ));
  const form = new FormData();
  form.set("deckId", id);
  form.set("operationKey", randomUUID());
  form.set("file", new Blob([bytes], { type: "image/png" }), "restart.png");
  const response = await fetch(`${base}/api/media`, {
    method: "POST",
    headers: { cookie },
    body: form,
  });
  const body = await response.json();
  check(response.status === 201 && !!body.assetId, "real media import succeeds");
  return body.assetId;
}

async function expectFrozenImage(page, id) {
  const image = page.locator("[data-element-id^='image-']");
  await expect(image).toHaveAttribute("data-media-state", "ready", { timeout: 20_000 });
  await expect(image.locator("img")).toHaveAttribute("src", new RegExp(`/api/media/${id}(?:\\?|$)`));
  await expect(page.locator("[data-element-id^='title-']")).toContainText("Restart frozen title");
}

async function mediaBytes(page) {
  const src = await page.locator("[data-element-id^='image-'] img").getAttribute("src");
  if (!src) throw new Error("Missing frozen image URL");
  const response = await page.request.get(new URL(src, base).href);
  check(response.status() === 200, "authorized frozen media request succeeds");
  return {
    bytes: Buffer.from(await response.body()),
    width: response.headers()["x-media-width"],
    height: response.headers()["x-media-height"],
  };
}

try {
  server = await startServer();
  const initialPid = server.pid;
  ownerEmail = `graphic-restart-${Date.now()}@example.test`;
  let result = await trpc("auth.register", { email: ownerEmail, password: "password123" });
  const cookie = result.cookie;
  check(result.data?.user?.email === ownerEmail, "host registered");
  result = await trpc("decks.create", { title: "Graphic restart smoke" }, cookie);
  deckId = result.data?.id;
  check(!!deckId, "deck created");
  result = await trpc("decks.addSlide", {
    id: deckId,
    type: "content",
    data: presetData(),
    imageId: null,
    structureVersion: 0,
    operationKey: randomUUID(),
  }, cookie);
  const slide = result.data;
  check(!!slide?.id, "graphic slide created");
  assetId = await importPhoto(deckId, cookie);
  result = await trpc("decks.updateSlide", {
    deckId,
    slideId: slide.id,
    data: withImage(slide.data, assetId),
    timerSeconds: null,
    imageId: null,
    version: slide.version,
  }, cookie);
  const associated = await prisma.slideMediaReference.findMany({ where: { slideId: slide.id } });
  check(
    result.data?.imageId === null && associated.length === 1 && associated[0]?.mediaId === assetId,
    "graphic and media identity associated through a V2 relation",
  );
  const deck = await readDeck(deckId, cookie);
  result = await trpc("sessions.create", {
    deckId,
    deckVersion: deck.version,
    structureVersion: deck.structureVersion,
    slideVersions: Object.fromEntries(deck.slides.map((item) => [item.id, item.version])),
  }, cookie);
  sessionId = result.data?.sessionId;
  const pin = result.data?.pin;
  check(!!sessionId && !!pin, "session created with durable media");
  await prisma.gameSession.update({
    where: { id: sessionId },
    data: { status: "running", phase: "show", currentSlideIndex: 0 },
  });
  result = await trpc("decks.delete", { id: deckId }, cookie);
  check(result.data?.id === deckId, "source deck deleted before first playback");

  browser = await chromium.launch({ headless: true });
  const projector = await (await browser.newContext()).newPage();
  await projector.goto(`${base}/s/${pin}`);
  await expectFrozenImage(projector, assetId);
  const before = await mediaBytes(projector);
  const player = await (await browser.newContext()).newPage();
  await player.goto(`${base}/play?pin=${pin}`);
  await player.getByPlaceholder("6-digit PIN").fill(pin);
  await player.getByPlaceholder("Display name").fill("Restart player");
  await player.getByRole("button", { name: "Join", exact: true }).click();
  await expectFrozenImage(player, assetId);
  check(true, "projector and player render the frozen graphic without the deck");

  await stopServer(server);
  server = await startServer();
  check(server.pid !== initialPid, "a new production process replaced the old process");
  await projector.reload();
  await expectFrozenImage(projector, assetId);
  await player.reload();
  await expectFrozenImage(player, assetId);
  const after = await mediaBytes(projector);
  check(before.bytes.equals(after.bytes), "identical media bytes survive the process restart");
  check(before.width === after.width && before.height === after.height, "normalized dimensions survive the restart");
  check(true, "projector reload and player rejoin retain the original frozen graphic");

  const restarted = new PrismaClient();
  try {
    const frozen = await restarted.sessionSlide.findUniqueOrThrow({
      where: { sessionId_id: { sessionId, id: slide.id } },
    });
    const frozenReferences = await restarted.sessionSlideMediaReference.count({
      where: { sessionId, slideId: slide.id },
    });
    check(
      frozen.imageId === null && frozen.mediaId === null && frozenReferences === 1,
      "new client reads the durable frozen V2 media relation",
    );
  } finally {
    await restarted.$disconnect();
  }
  console.log("Graphic restart smoke passed");
} finally {
  if (browser) await browser.close();
  await stopServer(server);
  const owner = ownerEmail ? await prisma.user.findUnique({ where: { email: ownerEmail } }) : null;
  if (sessionId) await prisma.gameSession.deleteMany({ where: { id: sessionId } });
  if (owner) await prisma.mediaImportOperation.deleteMany({ where: { ownerId: owner.id } });
  if (deckId) await prisma.deck.deleteMany({ where: { id: deckId } });
  if (assetId) {
    const media = await prisma.media.findUnique({ where: { id: assetId } });
    await prisma.media.deleteMany({ where: { id: assetId } });
    if (media?.storageKey) await rm(join(mediaRoot, media.storageKey), { force: true });
  }
  if (owner) await prisma.user.deleteMany({ where: { id: owner.id } });
  await prisma.$disconnect();
  closeSync(log);
}
