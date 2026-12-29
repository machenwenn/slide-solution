import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import {
  createDeckWithGraphicSlide,
  registerHost,
  startSession,
  waitForSlideSaved,
} from "../support/test-utils";

const PHOTO = "e2e/visual/visual.spec.ts-snapshots/login-phone-chromium-linux.png";
const PRIVATE_NOTE = "Acceptance private graphic note";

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

async function createTextImage(host: Page, title: string): Promise<void> {
  await createDeckWithGraphicSlide(host, "text-image", title, {
    title: "Acceptance graphic title",
    text: "Acceptance body é和 😀",
    imageAlt: "Acceptance graphic title",
  });
  await host.locator("[data-gesture-id^='image-']").click();
}

async function importPhoto(host: Page): Promise<void> {
  const imported = host.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/media" && response.request().method() === "POST",
  );
  const saved = waitForSlideSaved(host);
  await host.locator("[data-import-image]").click();
  await host.locator("[data-image-file-input]").setInputFiles(PHOTO);
  await host.locator("[data-picker-confirm]").click();
  expect((await imported).status()).toBe(201);
  await saved;
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
}

async function createImportedGraphic(host: Page, title: string): Promise<void> {
  await createTextImage(host, title);
  await importPhoto(host);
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
  await expect(image.locator("img")).toHaveAttribute("src", new RegExp(`/api/media/${assetId}(?:\\?|$)`));
}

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

