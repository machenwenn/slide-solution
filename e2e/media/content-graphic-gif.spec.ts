import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { animatedGif } from "../../apps/web/src/server/media/testing/gif-fixtures";
import { addGraphicSlide, createDeckWithSlide, registerHost, startSession, waitForSlideSaved } from "../support/test-utils";

interface MediaDescriptor {
  assetId: string;
  mime: string;
  width: number;
  height: number;
}

interface DeckSlide {
  id: string;
  data: {
    type: string;
    graphic?: { elements: Record<string, { kind: string; assetId: string | null }> };
  };
  imageId: string | null;
}

interface DeckResponse {
  id: string;
  slides: DeckSlide[];
}

interface SharpMetadata {
  format?: string;
  width?: number;
  height?: number;
  pageHeight?: number;
  pages?: number;
  delay?: number[];
  loop?: number;
}

interface SharpPipeline {
  metadata(): Promise<SharpMetadata>;
  raw(): SharpPipeline;
  toBuffer(): Promise<Buffer>;
}

interface SharpFactory {
  (input: Buffer, options?: { animated?: boolean; page?: number; pages?: number }): SharpPipeline;
}

const requireWeb = createRequire(resolve(__dirname, "../../apps/web/package.json")) as (id: string) => unknown;
const sharp = requireWeb("sharp") as SharpFactory;

function imageAsset(slide: DeckSlide | undefined): string | null {
  const image = Object.values(slide?.data.graphic?.elements ?? {}).find((element) => element.kind === "image");
  return image?.assetId ?? null;
}

async function cookieHeader(host: Page): Promise<string> {
  const cookies = await host.context().cookies();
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


async function createGraphicDeck(host: Page): Promise<void> {
  await createDeckWithSlide(host, "content", "Animated graphic GIF", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addGraphicSlide(host, "text-image");
  await host.locator("[data-gesture-id^='image-']").click();
}

async function importGif(host: Page, path: string): Promise<MediaDescriptor> {
  const imported = host.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/media" && response.request().method() === "POST",
  );
  const saved = waitForSlideSaved(host);
  await host.locator("[data-import-image]").click();
  await host.locator("[data-image-file-input]").setInputFiles(path);
  await host.locator("[data-picker-confirm]").click();
  const response = await imported;
  expect(response.status()).toBe(201);
  const descriptor = await response.json() as MediaDescriptor;
  await saved;
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
  return descriptor;
}

function digest(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

test("animated GIF survives normalization, library derivatives, projection and reduced motion", async ({ browser }) => {
  test.setTimeout(120_000);
  const directory = await mkdtemp(join(tmpdir(), "graphic-gif-e2e-"));
  try {
    const fixture = join(directory, "original.gif");
    await writeFile(fixture, await animatedGif(64, 32));
    const host = await registerHost(browser, "graphic-gifanimated", {
      viewport: { width: 1280, height: 800 },
      reducedMotion: "no-preference",
    });
    await createGraphicDeck(host);
    const descriptor = await importGif(host, fixture);
    expect(descriptor).toMatchObject({ mime: "image/gif", width: 64, height: 32 });
    const deck = await readDeck(host);
    expect(deck.slides[1]?.imageId).toBeNull();
    expect(imageAsset(deck.slides[1])).toBe(descriptor.assetId);

    const storedResponse = await host.request.get(`/api/media/${descriptor.assetId}`);
    expect(storedResponse.status()).toBe(200);
    expect(storedResponse.headers()["content-type"]).toBe("image/gif");
    const stored = await storedResponse.body();
    const metadata = await sharp(stored, { animated: true, pages: -1 }).metadata();
    expect(metadata).toMatchObject({
      format: "gif",
      width: 64,
      height: 96,
      pageHeight: 32,
      pages: 3,
      delay: [40, 80, 120],
      loop: 0,
    });
    const colors = new Set<string>();
    for (let page = 0; page < 3; page += 1) {
      const pixel = await sharp(stored, { animated: true, page, pages: 1 }).raw().toBuffer();
      colors.add(pixel.subarray(0, 4).toString("hex"));
    }
    expect(colors.size).toBe(3);

    const editorImage = host.locator("[data-element-id^='image-']");
    await expect(editorImage).toHaveAttribute("data-media-state", "ready");
    await expect(editorImage.locator("img")).toHaveAttribute("data-media-mime", "image/gif");
    await expect(editorImage.locator("img")).toHaveAttribute("src", new RegExp(`/api/media/${descriptor.assetId}$`));

    // Open the picker on the library tab and verify the GIF card renders
    // with its badge and thumbnail. The thumbnail derivative itself is
    // verified via a direct API call below so the test does not depend on
    // the browser's HTTP cache behaviour for the network event.
    await host.locator("[data-import-image]").click();
    await host.getByRole("tab", { name: "My images", exact: true }).click();
    const card = host.locator(`[data-library-image='${descriptor.assetId}']`);
    await expect(card).toBeVisible();
    await expect(card.getByText("GIF", { exact: true })).toBeVisible();
    await expect(card.locator("img")).toHaveAttribute("src", /thumbnail=320/);
    await expect.poll(() => card.locator("img").evaluate((image: HTMLImageElement) =>
      image.complete && image.naturalWidth > 0,
    )).toBe(true);

    const thumbnail = await host.request.get(
      `/api/media/${descriptor.assetId}?thumbnail=320`,
    );
    expect(thumbnail.status()).toBe(200);
    expect(thumbnail.headers()["content-type"]).toBe("image/webp");
    const thumbnailMetadata = await sharp(await thumbnail.body()).metadata();
    expect(thumbnailMetadata).toMatchObject({ format: "webp", width: 64, height: 32 });
    await host.getByRole("button", { name: "Close", exact: true }).click();

    const pin = await startSession(host);
    await host.getByRole("button", { name: "Start", exact: true }).click();
    await host.getByRole("button", { name: "Next", exact: true }).click();
    const animated = await (await browser.newContext({ reducedMotion: "no-preference" })).newPage();
    await animated.goto(`/s/${pin}`);
    const animatedImage = animated.locator("[data-element-id^='image-']");
    await expect(animatedImage).toHaveAttribute("data-media-state", "ready");
    const animatedSrc = await animatedImage.locator("img").getAttribute("src");
    expect(animatedSrc).toContain(`/api/media/${descriptor.assetId}`);
    expect(animatedSrc).not.toContain("static=1");
    const samples: Buffer[] = [];
    for (const wait of [0, 90, 90]) {
      if (wait > 0) await animated.waitForTimeout(wait);
      samples.push(await animatedImage.screenshot({ animations: "allow" }));
    }
    expect(new Set(samples.map(digest)).size).toBeGreaterThan(1);

    const reduced = await (await browser.newContext({ reducedMotion: "reduce" })).newPage();
    await reduced.goto(`/s/${pin}`);
    const reducedImage = reduced.locator("[data-element-id^='image-']");
    await expect(reducedImage).toHaveAttribute("data-media-state", "ready");
    await expect(reducedImage.locator("img")).toHaveAttribute("data-static-frame", "true");
    const reducedSrc = await reducedImage.locator("img").getAttribute("src");
    expect(reducedSrc).toContain("static=1");
    const staticResponse = await reduced.request.get(new URL(reducedSrc ?? "", reduced.url()).href);
    expect(staticResponse.status()).toBe(200);
    expect(staticResponse.headers()["content-type"]).toBe("image/webp");
    expect(await sharp(await staticResponse.body()).metadata()).toMatchObject({
      format: "webp",
      width: 64,
      height: 32,
    });
    const staticFirst = await reducedImage.screenshot({ animations: "allow" });
    await reduced.waitForTimeout(160);
    const staticSecond = await reducedImage.screenshot({ animations: "allow" });
    expect(digest(staticFirst)).toBe(digest(staticSecond));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("a local animated GIF drop imports exactly once", async ({ browser }) => {
  const directory = await mkdtemp(join(tmpdir(), "graphic-gif-drop-"));
  try {
    const fixture = join(directory, "drop.gif");
    await writeFile(fixture, await animatedGif(64, 32));
    const bytes = await readFile(fixture);
    const host = await registerHost(browser, "graphic-gif-drop");
    await createGraphicDeck(host);
    let posts = 0;
    host.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/media" && request.method() === "POST") posts += 1;
    });
    const imported = host.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/media" && response.request().method() === "POST",
    );
    const saved = waitForSlideSaved(host);
    await host.locator("[data-import-image]").click();
    await host.evaluate((data) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(data)], "drop.gif", { type: "image/gif" }));
      document.querySelector("[data-upload-image]")?.dispatchEvent(new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
      }));
    }, Array.from(bytes));
    // Dropping only stages the candidate; confirmation sends the upload.
    expect(posts).toBe(0);
    await host.locator("[data-picker-confirm]").click();
    expect((await imported).status()).toBe(201);
    await saved;
    await expect(host.locator("[data-media-picker]")).toHaveCount(0);
    expect(posts).toBe(1);
    expect(imageAsset((await readDeck(host)).slides[1])).toBeTruthy();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
