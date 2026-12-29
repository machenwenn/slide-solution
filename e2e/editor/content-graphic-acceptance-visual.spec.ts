import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import {
  addGraphicSlide,
  createDeckWithGraphicSlide,
  registerHost,
  startSession,
  waitForSlideSaved,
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

async function addGraphic(host: Page, preset: "title" | "quote"): Promise<void> {
  await addGraphicSlide(host, preset);
}

async function editGraphicText(host: Page, prefix: "title" | "quote", value: string): Promise<void> {
  await host.locator(`[data-gesture-id^='${prefix}-']`).dblclick();
  const input = host.locator(`[data-graphic-text-input^='${prefix}-']`);
  await expect(input).toBeVisible();
  const saved = waitForSlideSaved(host);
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

