import { expect, test, type Page } from "@playwright/test";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDeckWithSlide, registerHost } from "../support/test-utils";

const PHOTO_A = "e2e/visual/visual.spec.ts-snapshots/login-phone-chromium-linux.png";

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface GraphicElement {
  id: string;
  kind: string;
  role: string;
  rect: Rect;
  assetId?: string | null;
  fit?: string;
  focal?: { x: number; y: number };
}

interface GraphicDocument {
  background: string;
  elements: Record<string, GraphicElement>;
}

interface DeckSlide {
  id: string;
  data: {
    type: string;
    graphic?: GraphicDocument;
  };
  imageId: string | null;
  version: number;
  timerSeconds: number | null;
}

interface DeckResponse {
  id: string;
  slides: DeckSlide[];
}

interface SharpPipeline {
  png(): SharpPipeline;
  raw(): SharpPipeline;
  toFile(path: string): Promise<unknown>;
  toBuffer(options: { resolveWithObject: true }): Promise<{
    data: Buffer;
    info: { width: number; height: number; channels: number };
  }>;
}

interface SharpFactory {
  (input: Buffer, options?: { raw: { width: number; height: number; channels: 4 } }): SharpPipeline;
}

const requireWeb = createRequire(resolve(__dirname, "../../apps/web/package.json")) as (id: string) => unknown;
const sharp = requireWeb("sharp") as SharpFactory;

async function readDeck(host: Page): Promise<DeckResponse> {
  const deckId = new URL(host.url()).pathname.split("/").pop();
  const cookies = await host.context().cookies();
  const cookie = cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
  const input = encodeURIComponent(JSON.stringify({ "0": { json: { id: deckId } } }));
  const response = await host.request.get(`/api/trpc/decks.get?batch=1&input=${input}`, {
    headers: { cookie },
  });
  const body = await response.json() as Array<{ result?: { data?: { json?: DeckResponse } } }>;
  const deck = body[0]?.result?.data?.json;
  if (!deck) throw new Error("Deck response missing");
  return deck;
}

async function addTextImage(host: Page): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  await dialog.locator("[data-graphic-models]").click();
  const created = host.waitForResponse((response) => response.url().includes("decks.addSlide") && response.ok());
  await dialog.locator("[data-graphic-preset='text-image']").click();
  await created;
  await expect(dialog).toHaveCount(0);
  await host.locator("[data-gesture-id^='image-']").click();
  await expect(host.locator("[data-import-image]")).toBeVisible();
}

function waitForSave(host: Page) {
  return host.waitForResponse((response) => response.url().includes("decks.updateSlide") && response.ok());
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

function image(slide: DeckSlide | undefined): GraphicElement {
  const found = Object.values(slide?.data.graphic?.elements ?? {}).find((element) => element.kind === "image");
  if (!found) throw new Error("Missing image element");
  return found;
}

async function mutateGraphic(host: Page, mutation: (graphic: GraphicDocument) => void): Promise<void> {
  const deck = await readDeck(host);
  const slide = deck.slides[1];
  const graphic = slide?.data.graphic;
  if (!slide || !graphic) throw new Error("Missing graphic slide");
  const next = structuredClone(graphic);
  mutation(next);
  const cookies = await host.context().cookies();
  const cookie = cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
  const response = await host.request.post("/api/trpc/decks.updateSlide?batch=1", {
    headers: { cookie, "content-type": "application/json" },
    data: {
      "0": {
        json: {
          deckId: deck.id,
          slideId: slide.id,
          data: { ...slide.data, graphic: next },
          timerSeconds: slide.timerSeconds,
          imageId: slide.imageId,
          version: slide.version,
        },
      },
    },
  });
  expect(response.ok()).toBeTruthy();
}

async function selectGraphic(host: Page): Promise<void> {
  const slide = (await readDeck(host)).slides[1];
  if (!slide) throw new Error("Missing graphic slide");
  await host.locator(`[data-slide-row='${slide.id}']`).click();
  await host.locator("[data-graphic-object-selector]").selectOption(image(slide).id);
}

async function expectGestureAligned(host: Page): Promise<void> {
  const gesture = host.locator("[data-gesture-id^='image-']");
  const rendered = host.locator("[data-element-id^='image-']");
  await expect(gesture).toBeVisible();
  await expect.poll(async () => {
    const gestureBox = await gesture.boundingBox();
    const renderedBox = await rendered.boundingBox();
    if (!gestureBox || !renderedBox) return false;
    return (["x", "y", "width", "height"] as const).every((key) =>
      Math.abs(gestureBox[key] - renderedBox[key]) <= 1,
    );
  }).toBe(true);
}

test("transparent pixels and contain bands reveal the real background without resize writes", async ({ browser }) => {
  const directory = await mkdtemp(join(tmpdir(), "graphic-alpha-"));
  try {
    const width = 400;
    const height = 200;
    const pixels = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        if (x < width / 2) {
          pixels[offset] = 255;
          pixels[offset + 3] = 255;
        }
      }
    }
    const fixture = join(directory, "transparent.png");
    await sharp(pixels, { raw: { width, height, channels: 4 } }).png().toFile(fixture);

    const host = await registerHost(browser, "graphic-alpha", { viewport: { width: 1440, height: 900 } });
    await createDeckWithSlide(host, "content", "Graphic alpha");
    await expect(host.getByRole("dialog")).toHaveCount(0);
    await addTextImage(host);
    await host.locator("[data-gesture-id^='text-']").dblclick();
    const savedText = waitForSave(host);
    await host.locator("[data-graphic-text-input^='text-']").fill("OVERLAY");
    await savedText;
    await mutateGraphic(host, (graphic) => {
      graphic.background = "#112233";
      const text = Object.values(graphic.elements).find((element) => element.role === "text");
      if (!text) throw new Error("Missing text element");
      text.rect = { x: 1000, y: 450, width: 300, height: 150 };
    });
    await host.reload();
    await selectGraphic(host);
    await importPhoto(host, fixture);
    const rendered = host.locator("[data-element-id^='image-'][data-media-state='ready']");
    await expect(rendered).toBeVisible();
    await expect(rendered).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    expect(image((await readDeck(host)).slides[1]).focal).toEqual({ x: 0.5, y: 0.5 });

    const assetId = image((await readDeck(host)).slides[1]).assetId;
    if (!assetId) throw new Error("Missing imported alpha media");
    const mediaResponse = await host.request.get(`/api/media/${assetId}`);
    expect(mediaResponse.ok()).toBeTruthy();
    const mediaRaw = await sharp(await mediaResponse.body()).raw().toBuffer({ resolveWithObject: true });
    const alpha = new Set<number>();
    for (let index = 3; index < mediaRaw.data.length; index += mediaRaw.info.channels) {
      alpha.add(mediaRaw.data[index] ?? 0);
    }
    expect(alpha.has(0)).toBe(true);
    expect(alpha.has(255)).toBe(true);

    const plan = host.locator("[data-graphic-viewport='true']");
    const screenshot = await sharp(await plan.screenshot()).raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number) => {
      const left = Math.round(x / 1600 * (screenshot.info.width - 1));
      const top = Math.round(y / 900 * (screenshot.info.height - 1));
      const offset = (top * screenshot.info.width + left) * screenshot.info.channels;
      return Array.from(screenshot.data.subarray(offset, offset + 3));
    };
    expect(pixel(1450, 250)).toEqual([17, 34, 51]);
    expect(pixel(1400, 500)).toEqual([17, 34, 51]);
    expect(pixel(1100, 650)).toEqual([255, 0, 0]);
    expect(pixel(1450, 750)).toEqual([17, 34, 51]);
    const imageBox = await rendered.boundingBox();
    const textBox = await host.locator("[data-element-id^='text-']").boundingBox();
    if (!imageBox || !textBox) throw new Error("Missing overlap geometry");
    expect(Math.max(0, Math.min(imageBox.x + imageBox.width, textBox.x + textBox.width) - Math.max(imageBox.x, textBox.x))).toBeGreaterThan(0);
    expect(Math.max(0, Math.min(imageBox.y + imageBox.height, textBox.y + textBox.height) - Math.max(imageBox.y, textBox.y))).toBeGreaterThan(0);

    await mutateGraphic(host, (graphic) => {
      const current = Object.values(graphic.elements).find((element) => element.kind === "image");
      if (!current) throw new Error("Missing image element");
      current.fit = "cover";
      current.focal = { x: 0.75, y: 0.75 };
    });
    await host.reload();
    await selectGraphic(host);
    const legacyBefore = image((await readDeck(host)).slides[1]);
    expect(legacyBefore.fit).toBe("cover");
    expect(legacyBefore.focal).toEqual({ x: 0.75, y: 0.75 });
    const cropLeft = await host.locator("[data-element-id^='image-'] img").evaluate((element: HTMLImageElement) =>
      Number.parseFloat(element.style.left),
    );
    expect(cropLeft).toBeLessThan(0);

    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });
    await expectGestureAligned(host);
    await host.setViewportSize({ width: 1024, height: 768 });
    await expectGestureAligned(host);
    const cdp = await host.context().newCDPSession(host);
    await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1.25 });
    await expectGestureAligned(host);
    await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
    await cdp.detach();
    await host.setViewportSize({ width: 390, height: 844 });
    await expectGestureAligned(host);
    await host.locator("[data-graphic-properties]").click();
    await expect(host.locator("[data-import-image]")).toBeVisible();
    await host.getByRole("button", { name: "Preview", exact: true }).click();
    await expectGestureAligned(host);
    await host.setViewportSize({ width: 844, height: 390 });
    await expectGestureAligned(host);
    await host.setViewportSize({ width: 1024, height: 768 });
    await expectGestureAligned(host);
    expect(writes).toEqual([]);
    expect(image((await readDeck(host)).slides[1])).toEqual(legacyBefore);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("editor read states retry without losing media identity or creating saves", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-read-retry");
  await createDeckWithSlide(host, "content", "Graphic read retry");
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addTextImage(host);
  const empty = host.locator("[data-element-id^='image-'][data-media-state='empty']");
  await expect(empty).toBeVisible();
  await expect(empty).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  let holdGet = true;
  let failReads = false;
  let release = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let markFetched = () => undefined;
  const fetched = new Promise<void>((resolve) => { markFetched = resolve; });
  await host.route("**/api/media/*", async (route) => {
    const method = route.request().method();
    if (method !== "GET" && method !== "HEAD") {
      await route.continue();
      return;
    }
    if (failReads) {
      await route.fulfill({ status: 404, body: "" });
      return;
    }
    if (method === "GET" && holdGet) {
      markFetched();
      await gate;
    }
    await route.continue().catch(() => undefined);
  });
  await importPhoto(host, PHOTO_A);
  await fetched;
  await expect(host.locator("[data-element-id^='image-'][data-media-state='loading']")).toBeVisible();
  holdGet = false;
  release();
  await expect(host.locator("[data-element-id^='image-'][data-media-state='ready']")).toBeVisible();

  const slideId = (await readDeck(host)).slides[1]?.id;
  const assetId = (await readDeck(host)).slides[1]?.imageId;
  if (!slideId || !assetId) throw new Error("Missing read-retry target");
  const writes: string[] = [];
  host.on("request", (request) => {
    if (request.url().includes("decks.updateSlide")) writes.push(request.url());
  });
  failReads = true;
  await host.reload();
  await host.locator(`[data-slide-row='${slideId}']`).click();
  await expect(host.locator("[data-element-id^='image-'][data-media-state='error']")).toBeVisible();
  await expect(host.locator("[data-element-id^='image-'][data-media-state='error']")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(host.getByText(/This image is unavailable/)).toBeVisible();
  expect((await readDeck(host)).slides[1]?.imageId).toBe(assetId);
  expect(image((await readDeck(host)).slides[1]).assetId).toBe(assetId);

  failReads = false;
  await host.locator("[data-media-retry]").click();
  await expect(host.locator("[data-element-id^='image-'][data-media-state='ready']")).toBeVisible();
  await expect(host.locator("[data-media-retry]")).toHaveCount(0);
  expect(writes).toEqual([]);
  expect((await readDeck(host)).slides[1]?.imageId).toBe(assetId);

  await host.locator("[data-gesture-id^='image-']").click();
  const removed = waitForSave(host);
  await host.locator("[data-remove-image]").click();
  await removed;
  await expect(host.locator("[data-element-id^='image-'][data-media-state='empty']")).toBeVisible();
  expect((await readDeck(host)).slides[1]?.imageId).toBeNull();
  expect(image((await readDeck(host)).slides[1]).assetId).toBeNull();
  expect(writes).toHaveLength(1);
});
