import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import {
  createDeckWithGraphicSlide,
  registerHost,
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

function graphicImage(slide: DeckSlide | undefined): GraphicElement {
  const image = Object.values(slide?.data.graphic?.elements ?? {}).find((element) => element.kind === "image");
  if (!image) throw new Error("Missing graphic image");
  return image;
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
  const savedAlt = waitForSlideSaved(host);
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
  const savedMove = waitForSlideSaved(host);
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

