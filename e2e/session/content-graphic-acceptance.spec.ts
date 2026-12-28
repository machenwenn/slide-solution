import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import {
  createDeckWithSlide,
  fillEmptyGraphicZone,
  registerHost,
  startSession,
} from "../support/test-utils";

const PHOTO = "e2e/visual/visual.spec.ts-snapshots/login-phone-chromium-linux.png";
const PRIVATE_NOTE = "Acceptance private graphic note";
const PROOFS = "test-results/content-graphic-acceptance";

interface GraphicElement {
  id: string;
  kind: string;
  assetId?: string | null;
  rect?: { x: number; y: number; width: number; height: number };
}

interface DeckSlide {
  id: string;
  data: {
    type: string;
    graphic?: { elements: Record<string, GraphicElement> };
  };
  imageId: string | null;
  version: number;
  timerSeconds: number | null;
}

interface DeckResponse {
  id: string;
  slides: DeckSlide[];
}

async function cookieHeader(page: Page): Promise<string> {
  const cookies = await page.context().cookies();
  return cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
}

async function readDeck(host: Page): Promise<DeckResponse> {
  const deckId = new URL(host.url()).pathname.split("/").pop();
  const input = encodeURIComponent(JSON.stringify({ "0": { json: { id: deckId } } }));
  const response = await host.request.get(`/api/trpc/decks.get?batch=1&input=${input}`, {
    headers: { cookie: await cookieHeader(host) },
  });
  const body = await response.json() as Array<{ result?: { data?: { json?: DeckResponse } } }>;
  const deck = body[0]?.result?.data?.json;
  if (!deck) throw new Error("Deck response missing");
  return deck;
}

function waitForSave(host: Page) {
  return host.waitForResponse((response) => response.url().includes("decks.updateSlide") && response.ok());
}

async function convertToTextImage(host: Page, title: string): Promise<void> {
  await createDeckWithSlide(host, "content", title, { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  const titled = waitForSave(host);
  await host.getByRole("main").getByRole("textbox", { name: "Title", exact: true }).fill("Acceptance graphic title");
  await titled;
  const bodied = waitForSave(host);
  await host.getByRole("textbox", { name: "Body", exact: true }).fill("Acceptance body é和 😀");
  await bodied;
  await host.locator("[data-convert-graphic]").click();
  const converted = waitForSave(host);
  await host.locator("[data-graphic-preset='text-image']").click();
  await converted;
  await host.locator("[data-gesture-id^='image-']").click();
}

async function importPhoto(host: Page): Promise<void> {
  const imported = host.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/media" && response.request().method() === "POST",
  );
  const saved = waitForSave(host);
  await host.locator("[data-import-image]").click();
  await host.locator("[data-image-file-input]").setInputFiles(PHOTO);
  expect((await imported).status()).toBe(201);
  await saved;
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
}

async function createImportedGraphic(host: Page, title: string): Promise<void> {
  await convertToTextImage(host, title);
  await importPhoto(host);
  const noted = host.waitForResponse((response) => response.url().includes("decks.updateSpeakerNote") && response.ok());
  await host.locator("#speaker-note").fill(PRIVATE_NOTE);
  await noted;
}

async function addGraphic(host: Page, preset: "title" | "quote"): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  await dialog.locator("[data-graphic-models]").click();
  const created = host.waitForResponse((response) => response.url().includes("decks.addSlide") && response.ok());
  await dialog.locator(`[data-graphic-preset='${preset}']`).click();
  await created;
  await expect(dialog).toHaveCount(0);
  if (preset === "title") {
    await fillEmptyGraphicZone(host, "title", "Presentation title");
    await fillEmptyGraphicZone(host, "subtitle", "Supporting subtitle");
  } else {
    await fillEmptyGraphicZone(host, "quote", "Enter a memorable quote");
    await fillEmptyGraphicZone(host, "attribution", "Quote author");
  }
}

async function editGraphicText(host: Page, prefix: "title" | "quote", value: string): Promise<void> {
  await host.locator(`[data-gesture-id^='${prefix}-']`).dblclick();
  const input = host.locator(`[data-graphic-text-input^='${prefix}-']`);
  await expect(input).toBeVisible();
  const saved = waitForSave(host);
  await input.fill(value);
  await saved;
}

function graphicImage(slide: DeckSlide | undefined): GraphicElement {
  const image = Object.values(slide?.data.graphic?.elements ?? {}).find((element) => element.kind === "image");
  if (!image) throw new Error("Missing graphic image");
  return image;
}

async function expectMediaReady(page: Page, assetId: string): Promise<void> {
  const image = page.locator("[data-element-id^='image-']");
  await expect(image).toHaveAttribute("data-media-state", "ready");
  await expect(image.locator("img")).toHaveAttribute("src", new RegExp(`/api/media/${assetId}(?:\\?|$)`));
}

async function expectViewportRatio(page: Page): Promise<void> {
  const ratio = await page.locator("[data-graphic-viewport]").evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return rect.width / rect.height;
  });
  expect(ratio).toBeCloseTo(16 / 9, 2);
}

async function noGlobalScroll(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    height: document.documentElement.scrollHeight,
    width: document.documentElement.scrollWidth,
    windowHeight: window.innerHeight,
    windowWidth: window.innerWidth,
  }));
  expect(metrics.height).toBeLessThanOrEqual(metrics.windowHeight + 1);
  expect(metrics.width).toBeLessThanOrEqual(metrics.windowWidth + 1);
}

async function captureGraphic(page: Page, name: string, projector = false): Promise<void> {
  if (projector) {
    await page.evaluate(() => {
      for (const id of ["connected-count", "projector-timer", "projector-qr", "projector-reactions"]) {
        const element = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
        const overlay = element?.classList.contains("absolute") ? element : element?.parentElement;
        if (overlay) overlay.style.visibility = "hidden";
      }
    });
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expectViewportRatio(page);
  await page.locator("[data-graphic-viewport]").screenshot({
    path: `${PROOFS}/${name}.png`,
    animations: "disabled",
  });
}

test.beforeAll(async () => {
  await mkdir(PROOFS, { recursive: true });
});

test("integrated editor and projector captures cover every preset and desktop size", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-acceptance-desktop", { viewport: { width: 1280, height: 720 } });
  await createImportedGraphic(host, "Desktop graphic acceptance");
  await addGraphic(host, "title");
  await editGraphicText(host, "title", "Acceptance projected title");
  await addGraphic(host, "quote");
  await editGraphicText(host, "quote", "Acceptance quote é和 😀");
  const deck = await readDeck(host);
  const assetId = graphicImage(deck.slides[0]).assetId;
  const firstSlideId = deck.slides[0]?.id;
  if (!assetId || !firstSlideId) throw new Error("Missing desktop acceptance graphic");
  await host.locator(`[data-slide-row="${firstSlideId}"]`).click();

  for (const [width, height] of [[1280, 720], [1366, 768], [1920, 1080], [1024, 768]] as const) {
    await host.setViewportSize({ width, height });
    await expectMediaReady(host, assetId);
    await captureGraphic(host, `editor-text-image-${width}x${height}`);
  }

  const pin = await startSession(host);
  await host.getByRole("button", { name: "Start", exact: true }).click();
  const projector = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await projector.goto(`/s/${pin}`);
  await expectMediaReady(projector, assetId);
  for (const [width, height] of [[1280, 720], [1366, 768], [1920, 1080], [1024, 768]] as const) {
    await projector.setViewportSize({ width, height });
    await captureGraphic(projector, `projector-text-image-${width}x${height}`, true);
  }

  await projector.setViewportSize({ width: 1280, height: 720 });
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(projector.locator("[data-element-id^='title-']")).toContainText("Acceptance projected title");
  await captureGraphic(projector, "projector-title-1280x720", true);
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(projector.locator("[data-element-id^='quote-']")).toContainText("Acceptance quote é和 😀");
  await captureGraphic(projector, "projector-quote-1280x720", true);
});

test("touch selection, text input and movement preserve mobile layout without selection saves", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-acceptance-mobile", {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await host.setViewportSize({ width: 1280, height: 720 });
  await createImportedGraphic(host, "Mobile graphic acceptance");
  await host.setViewportSize({ width: 390, height: 844 });
  const before = graphicImage((await readDeck(host)).slides[0]);
  const gesture = host.locator("[data-gesture-id^='image-']");
  await gesture.tap();
  const properties = host.locator("[data-graphic-properties]");
  await expect(properties).toBeVisible();
  await properties.click();
  const alt = host.locator("[data-image-alt]");
  await expect(alt).toBeVisible();
  const savedAlt = waitForSave(host);
  await alt.fill("Mobile alt é和 😀");
  await savedAlt;
  await host.getByRole("button", { name: "Preview", exact: true }).click();

  const writes: string[] = [];
  host.on("request", (request) => {
    if (request.url().includes("decks.updateSlide")) writes.push(request.url());
  });
  await gesture.scrollIntoViewIfNeeded();
  const box = await gesture.boundingBox();
  if (!box) throw new Error("Missing mobile gesture box");
  expect(box.width).toBeGreaterThan(88);
  expect(box.height).toBeGreaterThan(88);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const cdp = await host.context().newCDPSession(host);
  const savedMove = waitForSave(host);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let step = 1; step <= 5; step++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x - step * 8, y: y - step * 4 }],
    });
    await host.waitForTimeout(20);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await savedMove;
  expect(writes).toHaveLength(1);
  const after = graphicImage((await readDeck(host)).slides[0]);
  expect(after.rect?.x).not.toBe(before.rect?.x);
  expect(after.rect?.y).not.toBe(before.rect?.y);
  await noGlobalScroll(host);
  await captureGraphic(host, "mobile-390x844");

  const writesBeforeResize = writes.length;
  for (const [width, height, name] of [
    [844, 390, "mobile-844x390"],
    [1024, 768, "tablet-1024x768"],
  ] as const) {
    await host.setViewportSize({ width, height });
    await host.waitForTimeout(400);
    await noGlobalScroll(host);
    await captureGraphic(host, name);
  }
  expect(writes).toHaveLength(writesBeforeResize);
});

test("HTTP and socket payloads preserve notes, storage paths and quiz solutions", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-acceptance-privacy");
  await createImportedGraphic(host, "Privacy graphic acceptance");
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  const quizCreated = host.waitForResponse((response) => response.url().includes("decks.addSlide") && response.ok());
  await dialog.locator("[data-slide-type='pickanswer']").click();
  await quizCreated;
  await expect(dialog).toHaveCount(0);
  const deck = await readDeck(host);
  const assetId = graphicImage(deck.slides[0]).assetId;
  if (!assetId) throw new Error("Missing privacy graphic");
  const prisma = new PrismaClient();
  const media = await prisma.media.findUniqueOrThrow({ where: { id: assetId } });
  await prisma.$disconnect();
  if (!media.storageKey) throw new Error("Missing private storage key");

  const pin = await startSession(host);
  await host.getByRole("button", { name: "Start", exact: true }).click();
  const player = await (await browser.newContext()).newPage();
  const frames: string[] = [];
  player.on("websocket", (socket) => {
    socket.on("framereceived", (event) => frames.push(String(event.payload)));
  });
  await player.goto(`/play?pin=${pin}`);
  await player.getByPlaceholder("6-digit PIN").fill(pin);
  await player.getByPlaceholder("Display name").fill("Privacy player");
  await player.getByRole("button", { name: "Join", exact: true }).click();
  await expectMediaReady(player, assetId);
  await expect.poll(() => frames.length).toBeGreaterThan(0);
  const graphicFrames = frames.join("\n");
  expect(graphicFrames).toContain(assetId);
  expect(graphicFrames).not.toContain(PRIVATE_NOTE);
  expect(graphicFrames).not.toContain(media.storageKey);

  const imageUrl = await player.locator("[data-element-id^='image-'] img").getAttribute("src");
  if (!imageUrl) throw new Error("Missing authorized image URL");
  const mediaResponse = await player.request.get(imageUrl);
  expect(mediaResponse.status()).toBe(200);
  expect(JSON.stringify(mediaResponse.headers())).not.toContain(media.storageKey);
  expect(JSON.stringify(mediaResponse.headers())).not.toContain(process.env.MEDIA_STORAGE_DIR ?? "missing-root");

  const frameCount = frames.length;
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(player.getByText("New question", { exact: true }).first()).toBeVisible();
  await expect.poll(() => frames.length).toBeGreaterThan(frameCount);
  const quizFrames = frames.slice(frameCount).join("\n");
  expect(quizFrames).not.toContain("correctIndex");
  expect(quizFrames).not.toContain(PRIVATE_NOTE);
  expect(quizFrames).not.toContain(media.storageKey);
});

test("classic and graphic content ignore legacy timers without question audio or automatic advance", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-acceptance-content-timer");
  await createDeckWithSlide(host, "content", "Content timer acceptance", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await expect(host.getByRole("spinbutton", { name: /Duration/ })).toHaveCount(0);
  await addGraphic(host, "title");
  await expect(host.getByRole("spinbutton", { name: /Duration/ })).toHaveCount(0);
  const deckId = new URL(host.url()).pathname.split("/").pop();
  if (!deckId) throw new Error("Missing content timer deck");
  const prisma = new PrismaClient();
  try {
    await prisma.slide.updateMany({ where: { deckId }, data: { timerSeconds: 5 } });
    await host.reload();
    await expect(host.getByRole("spinbutton", { name: /Duration/ })).toHaveCount(0);
    const pin = await startSession(host);
    const projector = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
    await projector.addInitScript(() => {
      const played: string[] = [];
      Object.assign(window, { __contentAcceptanceAudio: played });
      const originalPlay = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "play")?.value as (this: HTMLMediaElement) => Promise<void>;
      HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
        played.push(this.src);
        return originalPlay.call(this);
      };
    });
    await projector.goto(`/s/${pin}`);
    const playedAudio = () => projector.evaluate(() =>
      (window as unknown as { __contentAcceptanceAudio: string[] }).__contentAcceptanceAudio,
    );
    await expect.poll(async () => (await playedAudio()).length).toBeGreaterThan(0);
    await projector.evaluate(() => {
      (window as unknown as { __contentAcceptanceAudio: string[] }).__contentAcceptanceAudio.length = 0;
    });

    await host.getByRole("button", { name: "Start", exact: true }).click();
    await host.waitForTimeout(5_500);
    let session = await prisma.gameSession.findFirst({ where: { pin, status: "running" } });
    expect(session).toMatchObject({ phase: "show", currentSlideIndex: 0, phaseEndsAt: null });

    await host.getByRole("button", { name: "Next", exact: true }).click();
    await expect(projector.locator("[data-element-id^='title-']")).toBeVisible();
    await host.waitForTimeout(5_500);
    session = await prisma.gameSession.findFirst({ where: { pin, status: "running" } });
    expect(session).toMatchObject({ phase: "show", currentSlideIndex: 1, phaseEndsAt: null });
    expect(await playedAudio()).toEqual([]);
    const sourceSlides = await prisma.slide.findMany({ where: { deckId }, orderBy: { position: "asc" } });
    expect(sourceSlides.map((slide) => slide.timerSeconds)).toEqual([5, 5]);
  } finally {
    await prisma.$disconnect();
  }
});
