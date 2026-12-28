import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  createDeckWithSlide,
  joinPlayer,
  registerHost,
  startSession,
} from "../support/test-utils";

const PHOTO_A = "e2e/visual/visual.spec.ts-snapshots/login-phone-chromium-linux.png";
const PHOTO_B = "e2e/visual/visual.spec.ts-snapshots/register-phone-chromium-linux.png";
const PRIVATE_NOTE = "Graphic session private note";

interface GraphicElement {
  id: string;
  kind: string;
  assetId?: string | null;
}

interface DeckSlide {
  id: string;
  data: {
    type: string;
    title?: string;
    graphic?: { elements: Record<string, GraphicElement> };
  };
  imageId: string | null;
  version: number;
  timerSeconds: number | null;
}

interface DeckResponse {
  id: string;
  version: number;
  structureVersion: number;
  slides: DeckSlide[];
}

interface SessionResponse {
  session: { id: string; pin: string; status: string; phase: string };
  deck: { slides: DeckSlide[] };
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

async function readSession(host: Page): Promise<SessionResponse> {
  const sessionId = new URL(host.url()).searchParams.get("sessionId");
  if (!sessionId) throw new Error("Session ID missing from host URL");
  const input = encodeURIComponent(JSON.stringify({ "0": { json: { sessionId } } }));
  const response = await host.request.get(`/api/trpc/sessions.getById?batch=1&input=${input}`, {
    headers: { cookie: await cookieHeader(host) },
  });
  const body = await response.json() as Array<{ result?: { data?: { json?: SessionResponse } } }>;
  const session = body[0]?.result?.data?.json;
  if (!session) throw new Error("Session response missing");
  return session;
}

async function deleteDeck(host: Page, deckId: string): Promise<void> {
  const response = await host.request.post("/api/trpc/decks.delete?batch=1", {
    headers: { cookie: await cookieHeader(host), "content-type": "application/json" },
    data: { "0": { json: { id: deckId } } },
  });
  expect(response.status()).toBe(200);
}

function waitForSave(host: Page) {
  return host.waitForResponse((response) => response.url().includes("decks.updateSlide") && response.ok());
}

async function convertToTextImage(host: Page, title: string): Promise<void> {
  await createDeckWithSlide(host, "content", title, { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  const titled = waitForSave(host);
  await host.getByRole("main").getByRole("textbox", { name: "Title", exact: true }).fill("Remaining graphic title");
  await titled;
  await host.locator("[data-convert-graphic]").click();
  const converted = waitForSave(host);
  await host.locator("[data-graphic-preset='text-image']").click();
  await converted;
  await host.locator("[data-gesture-id^='image-']").click();
  await expect(host.locator("[data-import-image]")).toBeVisible();
}

async function importPhoto(host: Page, path: string): Promise<void> {
  const imported = host.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/media" && response.request().method() === "POST",
  );
  const saved = waitForSave(host);
  await host.locator("[data-import-image]").click();
  await host.locator("[data-image-file-input]").setInputFiles(path);
  expect((await imported).status()).toBe(201);
  await saved;
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
}

async function createImportedGraphic(host: Page, title: string): Promise<void> {
  await convertToTextImage(host, title);
  await importPhoto(host, PHOTO_A);
  const noted = host.waitForResponse((response) => response.url().includes("decks.updateSpeakerNote") && response.ok());
  await host.locator("#speaker-note").fill(PRIVATE_NOTE);
  await noted;
}

function graphicImage(slide: DeckSlide | undefined): GraphicElement {
  const image = Object.values(slide?.data.graphic?.elements ?? {}).find((element) => element.kind === "image");
  if (!image) throw new Error("Missing graphic image");
  return image;
}

async function expectMediaReady(page: Page, assetId: string): Promise<void> {
  const image = page.locator("[data-element-id^='image-']");
  await expect(image).toHaveAttribute("data-media-state", "ready");
  await expect(image.locator("img")).toHaveAttribute("src", new RegExp(`/api/media/${assetId}\\?`));
}

test("projector and player reconnect to the frozen graphic after replacement and deck deletion", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-session-frozen");
  await createImportedGraphic(host, "Frozen graphic session");
  const deckUrl = host.url();
  const before = await readDeck(host);
  const deckId = before.id;
  const slideId = before.slides[0]?.id;
  const originalAsset = graphicImage(before.slides[0]).assetId;
  if (!slideId || !originalAsset) throw new Error("Missing source graphic media");

  const pin = await startSession(host);
  const launched = await readSession(host);
  const sessionId = launched.session.id;
  expect(graphicImage(launched.deck.slides[0]).assetId).toBe(originalAsset);
  expect(launched.deck.slides[0]?.imageId).toBe(originalAsset);
  await host.getByRole("button", { name: "Start", exact: true }).click();

  const projector = await (await browser.newContext()).newPage();
  await projector.goto(`/s/${pin}`);
  await expectMediaReady(projector, originalAsset);
  const player = await joinPlayer(browser, pin, "Graphic player");
  await expectMediaReady(player, originalAsset);

  const editor = await host.context().newPage();
  await editor.goto(deckUrl);
  await editor.locator("[data-gesture-id^='image-']").click();
  await importPhoto(editor, PHOTO_B);
  const replacement = graphicImage((await readDeck(editor)).slides[0]).assetId;
  expect(replacement).toBeTruthy();
  expect(replacement).not.toBe(originalAsset);
  await deleteDeck(editor, deckId);
  await editor.close();

  await projector.reload();
  await expectMediaReady(projector, originalAsset);
  await player.reload();
  await expectMediaReady(player, originalAsset);

  const historicalUrl = `/api/media/${originalAsset}?host=1&sessionId=${sessionId}`;
  const historical = await host.request.get(historicalUrl);
  expect(historical.status()).toBe(200);
  expect(historical.headers()["x-media-width"]).toBeTruthy();
  const frozen = await readSession(host);
  expect(graphicImage(frozen.deck.slides[0]).assetId).toBe(originalAsset);
  expect(JSON.stringify(frozen)).not.toContain(PRIVATE_NOTE);

  await host.getByRole("button", { name: "End now", exact: true }).click();
  await expect(host.getByRole("button", { name: "End now", exact: true })).toHaveCount(0);
  const publicRead = await projector.request.get(
    `/api/media/${originalAsset}?pin=${pin}&slideId=${slideId}&sessionId=${sessionId}`,
  );
  expect(publicRead.status()).toBe(404);
  expect((await host.request.get(historicalUrl)).status()).toBe(200);
});

test("missing historical bytes show a localized fallback without blocking the room", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-session-fallback");
  await createImportedGraphic(host, "Graphic fallback session");
  const deck = await readDeck(host);
  const assetId = graphicImage(deck.slides[0]).assetId;
  if (!assetId) throw new Error("Missing fallback media");
  const pin = await startSession(host);
  await host.getByRole("button", { name: "Start", exact: true }).click();
  const projector = await (await browser.newContext()).newPage();
  await projector.goto(`/s/${pin}`);
  await expectMediaReady(projector, assetId);
  await projector.close();

  const prisma = new PrismaClient();
  try {
    const media = await prisma.media.findUniqueOrThrow({ where: { id: assetId } });
    const root = process.env.MEDIA_STORAGE_DIR;
    if (!root || !media.storageKey) throw new Error("Missing test media storage");
    await rm(join(root, media.storageKey));
  } finally {
    await prisma.$disconnect();
  }

  const reopened = await (await browser.newContext()).newPage();
  await reopened.goto("/login");
  await reopened.evaluate(() => localStorage.setItem("slide_solution_locale", "fr"));
  await reopened.goto(`/s/${pin}`);
  await expect(reopened.locator("[data-element-id^='image-']")).toHaveAttribute("data-media-state", "error");
  await expect(reopened.locator("[data-media-retry]")).toHaveCount(0);
  await expect(reopened.getByText("Cette image est indisponible. Le reste de la diapositive peut encore être présenté.")).toBeVisible();
  await expect(reopened.locator("[data-element-id^='title-']")).toContainText("Remaining graphic title");
  await host.getByRole("button", { name: "Next", exact: true }).click();
  await expect(host.getByRole("button", { name: "End session", exact: true })).toBeVisible();
});

test("launch explains unavailable media in the host locale and creates no session", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-session-launch-media");
  await convertToTextImage(host, "Unavailable graphic launch");
  const deck = await readDeck(host);
  const slide = deck.slides[0];
  const graphic = slide?.data.graphic;
  if (!slide || !graphic) throw new Error("Missing launch graphic");
  const key = randomUUID();
  const prisma = new PrismaClient();
  try {
    await prisma.$transaction(async (tx) => {
      const ownedDeck = await tx.deck.findUniqueOrThrow({ where: { id: deck.id } });
      const media = await tx.media.create({
        data: {
          path: key,
          storageKey: key,
          mime: "image/png",
          size: 1,
          width: 1,
          height: 1,
          state: "pending",
          ownerId: ownedDeck.ownerId,
        },
      });
      const elements = Object.fromEntries(
        Object.entries(graphic.elements).map(([id, element]) => [
          id,
          element.kind === "image" ? { ...element, assetId: media.id } : element,
        ]),
      );
      await tx.slide.update({
        where: { id: slide.id },
        data: { data: { ...slide.data, graphic: { ...graphic, elements } }, imageId: media.id },
      });
    });
    await host.reload();
    await host.getByRole("button", { name: "Present", exact: true }).click();
    await expect(host.getByText("A required image is unavailable. Import it again before presenting.")).toBeVisible();
    await expect(host).toHaveURL(new RegExp(`/presentations/${deck.id}$`));
    expect(await prisma.gameSession.count({ where: { deckId: deck.id } })).toBe(0);
  } finally {
    await prisma.$disconnect();
  }
});
