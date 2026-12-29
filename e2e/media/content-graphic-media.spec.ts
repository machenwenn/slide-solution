import { expect, test, type Page, type Route } from "@playwright/test";
import { addGraphicSlide, createDeckWithSlide, registerHost, waitForSlideSaved } from "../support/test-utils";

const PHOTO_A = "e2e/visual/visual.spec.ts-snapshots/login-phone-chromium-linux.png";
const PHOTO_B = "e2e/visual/visual.spec.ts-snapshots/register-phone-chromium-linux.png";

interface ImageElement {
  id: string;
  kind: string;
  role: string;
  assetId: string | null;
  alt: string;
  fit: string;
  focal: { x: number; y: number };
}

interface DeckSlide {
  id: string;
  data: {
    type: string;
    graphic?: { schemaVersion?: number; elements: Record<string, ImageElement> };
  };
  imageId: string | null;
  version: number;
  timerSeconds: number | null;
}

interface DeckResponse {
  id: string;
  slides: DeckSlide[];
}

async function readDeck(host: Page, deckId = new URL(host.url()).pathname.split("/").pop()): Promise<DeckResponse> {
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
  await addGraphicSlide(host, "text-image");
  await host.locator("[data-gesture-id^='image-']").click();
  await expect(host.locator("[data-import-image]")).toBeVisible();
}

function waitForImport(host: Page) {
  return host.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/media" && response.request().method() === "POST",
  );
}


async function chooseImageFile(host: Page, path: string): Promise<void> {
  await host.locator("[data-import-image]").click();
  await host.locator("[data-image-file-input]").setInputFiles(path);
}

// Confirmation is an explicit step in every flow: choosing a file only stages
// a candidate with a local preview. No upload or association happens until
// the user activates "Select".
async function confirmPickerSelection(host: Page): Promise<void> {
  await host.locator("[data-picker-confirm]").click();
}

async function cancelAndCloseImagePicker(host: Page): Promise<void> {
  await host.locator("[data-media-picker]").getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
}

async function importPhoto(host: Page, path: string): Promise<void> {
  await chooseImageFile(host, path);
  // Intermediate state: the candidate is staged, nothing is uploaded yet.
  await expect(host.locator("[data-picker-footer-summary]")).not.toHaveText("No image selected");
  const imported = waitForImport(host);
  const saved = waitForSlideSaved(host);
  await confirmPickerSelection(host);
  const response = await imported;
  expect(response.status()).toBe(201);
  await saved;
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
}

function image(slide: DeckSlide | undefined): ImageElement {
  const found = Object.values(slide?.data.graphic?.elements ?? {}).find((element) => element.kind === "image");
  if (!found) throw new Error("Missing image element");
  return found;
}

async function setLegacyFocal(host: Page, focal: { x: number; y: number }): Promise<void> {
  const deck = await readDeck(host);
  const slide = deck.slides[1];
  const graphic = slide?.data.graphic;
  if (!slide || !graphic) throw new Error("Missing legacy graphic");
  const target = image(slide);
  const cookies = await host.context().cookies();
  const cookie = cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
  const response = await host.request.post("/api/trpc/decks.updateSlide?batch=1", {
    headers: { cookie, "content-type": "application/json" },
    data: {
      "0": {
        json: {
          deckId: deck.id,
          slideId: slide.id,
          data: {
            ...slide.data,
            graphic: {
              ...graphic,
              elements: { ...graphic.elements, [target.id]: { ...target, focal } },
            },
          },
          timerSeconds: slide.timerSeconds,
          imageId: slide.imageId,
          version: slide.version,
        },
      },
    },
  });
  expect(response.ok()).toBeTruthy();
}

async function continueUnlessPost(route: Route): Promise<boolean> {
  if (route.request().method() === "POST") return false;
  await route.continue();
  return true;
}

test("real import, alt, fit, centered replacement and reload preserve media identity", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-media-real");
  await createDeckWithSlide(host, "content", "Graphic real media", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addTextImage(host);
  await importPhoto(host, PHOTO_A);
  let slide = (await readDeck(host)).slides[1];
  const firstAsset = image(slide).assetId;
  expect(firstAsset).toBeTruthy();
  expect(slide?.imageId).toBeNull();
  await expect(host.locator("[data-element-id^='image-'][data-media-state='ready']")).toBeVisible();

  let saved = waitForSlideSaved(host);
  await host.locator("[data-image-alt]").fill("Phone mockup");
  await saved;
  saved = waitForSlideSaved(host);
  await host.locator("[data-image-fit]").selectOption("cover");
  await saved;
  await expect(host.locator("[data-focal-point]")).toHaveCount(0);
  slide = (await readDeck(host)).slides[1];
  expect(image(slide).alt).toBe("Phone mockup");
  expect(image(slide).fit).toBe("cover");
  expect(image(slide).focal).toEqual({ x: 0.5, y: 0.5 });

  await importPhoto(host, PHOTO_B);
  slide = (await readDeck(host)).slides[1];
  expect(image(slide).assetId).not.toBe(firstAsset);
  expect(slide?.imageId).toBeNull();
  const replacement = image(slide).assetId;
  expect(image(slide).alt).toBe("");
  expect(image(slide).focal).toEqual({ x: 0.5, y: 0.5 });
  await host.reload();
  slide = (await readDeck(host)).slides[1];
  expect(image(slide).assetId).toBe(replacement);
  expect(slide?.imageId).toBeNull();
  expect(image(slide).alt).toBe("");
  expect(image(slide).fit).toBe("cover");
  expect(image(slide).focal).toEqual({ x: 0.5, y: 0.5 });
});

test("localized import failure preserves the target and retry succeeds", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-media-retry");
  await createDeckWithSlide(host, "content", "Graphic media retry", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addTextImage(host);
  let attempts = 0;
  await host.route("**/api/media", async (route) => {
    if (await continueUnlessPost(route)) return;
    attempts += 1;
    if (attempts === 1) {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "MEDIA_IMPORT_FAILED" } }),
      });
    } else {
      await route.continue();
    }
  });
  await chooseImageFile(host, PHOTO_A);
  // No upload before confirmation.
  expect(attempts).toBe(0);
  const failed = waitForImport(host);
  await confirmPickerSelection(host);
  await failed;
  await expect(host.getByText(/Import failed. The previous image is preserved/)).toBeVisible();
  expect(image((await readDeck(host)).slides[1]).assetId).toBeNull();
  const retried = waitForImport(host);
  const saved = waitForSlideSaved(host);
  // Retry returns to the choosing phase; confirmation re-sends the upload.
  await host.getByRole("button", { name: "Retry", exact: true }).click();
  await confirmPickerSelection(host);
  expect((await retried).status()).toBe(201);
  await saved;
  expect(attempts).toBe(2);
  expect(image((await readDeck(host)).slides[1]).assetId).toBeTruthy();
});

test("cancel keeps the previous image and ignores the late replacement", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-media-cancel");
  await createDeckWithSlide(host, "content", "Graphic media cancel", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addTextImage(host);
  await importPhoto(host, PHOTO_A);
  const original = image((await readDeck(host)).slides[1]).assetId;
  let release = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let fetched = () => undefined;
  const fetchedGate = new Promise<void>((resolve) => { fetched = resolve; });
  await host.route("**/api/media", async (route) => {
    if (await continueUnlessPost(route)) return;
    fetched();
    await gate;
    await route.continue().catch(() => undefined);
  });
  const writes: string[] = [];
  host.on("request", (request) => {
    if (request.url().includes("decks.updateSlide")) writes.push(request.url());
  });
  await chooseImageFile(host, PHOTO_B);
  // Staging a candidate sends no request.
  await host.waitForTimeout(200);
  expect(writes).toEqual([]);
  await confirmPickerSelection(host);
  await fetchedGate;
  // Stop the in-flight upload from the footer button.
  await host.getByRole("button", { name: "Stop upload", exact: true }).click();
  await cancelAndCloseImagePicker(host);
  release();
  await host.waitForTimeout(500);
  expect(image((await readDeck(host)).slides[1]).assetId).toBe(original);
  expect(writes).toEqual([]);
});

test("double file and slide change after cancellation prevent late associations", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-media-generation");
  await createDeckWithSlide(host, "content", "Graphic media generation", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addTextImage(host);
  let releaseFirst = () => undefined;
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  let markFirstFetched = () => undefined;
  const firstFetched = new Promise<void>((resolve) => { markFirstFetched = resolve; });
  let requests = 0;
  await host.route("**/api/media", async (route) => {
    if (await continueUnlessPost(route)) return;
    requests += 1;
    markFirstFetched();
    await firstGate;
    await route.continue().catch(() => undefined);
  });
  await chooseImageFile(host, PHOTO_A);
  // Changing the staged file before confirmation replaces the candidate
  // without any network request.
  await host.locator("[data-image-file-input]").setInputFiles(PHOTO_B);
  await host.waitForTimeout(200);
  expect(requests).toBe(0);
  const firstImport = waitForImport(host);
  const firstSave = waitForSlideSaved(host);
  await confirmPickerSelection(host);
  await firstFetched;
  releaseFirst();
  expect((await firstImport).status()).toBe(201);
  await firstSave;
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
  const associated = image((await readDeck(host)).slides[1]).assetId;
  expect(associated).toBeTruthy();
  await host.unroute("**/api/media");

  let releaseThird = () => undefined;
  const thirdGate = new Promise<void>((resolve) => { releaseThird = resolve; });
  let markThirdFetched = () => undefined;
  const thirdFetched = new Promise<void>((resolve) => { markThirdFetched = resolve; });
  await host.route("**/api/media", async (route) => {
    if (await continueUnlessPost(route)) return;
    markThirdFetched();
    await thirdGate;
    await route.continue().catch(() => undefined);
  });
  await chooseImageFile(host, PHOTO_A);
  await confirmPickerSelection(host);
  await thirdFetched;
  await host.getByRole("button", { name: "Stop upload", exact: true }).click();
  await cancelAndCloseImagePicker(host);
  await host.locator("[data-slide-row]").first().click();
  releaseThird();
  await host.waitForTimeout(500);
  const deck = await readDeck(host);
  expect(image(deck.slides[1]).assetId).toBe(associated);
  expect(deck.slides[0]?.data.graphic?.schemaVersion).toBe(2);
});

test("association and replacement undo restore exact media and legacy focal snapshots", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-media-snapshots");
  await createDeckWithSlide(host, "content", "Graphic media snapshots", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addTextImage(host);
  await importPhoto(host, PHOTO_A);
  const firstAsset = image((await readDeck(host)).slides[1]).assetId;
  let saved = waitForSlideSaved(host);
  await host.keyboard.press("Control+z");
  await saved;
  expect(image((await readDeck(host)).slides[1]).assetId).toBeNull();
  expect(image((await readDeck(host)).slides[1]).assetId).toBeNull();
  saved = waitForSlideSaved(host);
  await host.keyboard.press("Control+Shift+z");
  await saved;
  expect(image((await readDeck(host)).slides[1]).assetId).toBe(firstAsset);

  const legacyFocal = { x: 0.25, y: 0.75 };
  await setLegacyFocal(host, legacyFocal);
  const slideId = (await readDeck(host)).slides[1]?.id;
  const elementId = image((await readDeck(host)).slides[1]).id;
  if (!slideId) throw new Error("Missing graphic slide");
  await host.reload();
  await host.locator(`[data-slide-row='${slideId}']`).click();
  await host.locator(`[data-gesture-id='${elementId}']`).click();
  await importPhoto(host, PHOTO_B);
  const replacement = image((await readDeck(host)).slides[1]).assetId;
  expect(replacement).toBeTruthy();
  expect(replacement).not.toBe(firstAsset);
  expect(image((await readDeck(host)).slides[1]).assetId).toBe(replacement);
  expect(image((await readDeck(host)).slides[1]).focal).toEqual({ x: 0.5, y: 0.5 });

  saved = waitForSlideSaved(host);
  await host.keyboard.press("Control+z");
  await saved;
  let slide = (await readDeck(host)).slides[1];
  expect(slide?.imageId).toBeNull();
  expect(image(slide).assetId).toBe(firstAsset);
  expect(image(slide).focal).toEqual(legacyFocal);
  saved = waitForSlideSaved(host);
  await host.keyboard.press("Control+Shift+z");
  await saved;
  slide = (await readDeck(host)).slides[1];
  expect(slide?.imageId).toBeNull();
  expect(image(slide).assetId).toBe(replacement);
  expect(image(slide).focal).toEqual({ x: 0.5, y: 0.5 });
  await expect(host.locator("[data-focal-point]")).toHaveCount(0);
});

test("remove image is atomic, reversible, retained, and launchable while empty", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-media-remove");
  await createDeckWithSlide(host, "content", "Graphic media removal", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addTextImage(host);
  await importPhoto(host, PHOTO_A);
  const assetId = image((await readDeck(host)).slides[1]).assetId;
  if (!assetId) throw new Error("Missing imported asset");
  const mediaReads: string[] = [];
  const deletions: string[] = [];
  host.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === `/api/media/${assetId}` && (request.method() === "GET" || request.method() === "HEAD")) {
      mediaReads.push(request.url());
    }
    if (request.method() === "DELETE") deletions.push(request.url());
  });

  let saved = waitForSlideSaved(host);
  await host.locator("[data-remove-image]").click();
  await saved;
  let slide = (await readDeck(host)).slides[1];
  expect(slide?.imageId).toBeNull();
  expect(image(slide).assetId).toBeNull();
  const empty = host.locator("[data-element-id^='image-'][data-media-state='empty']");
  await expect(empty).toBeVisible();
  await expect(empty).not.toHaveClass(/bg-surface-muted/);
  expect(mediaReads).toEqual([]);

  saved = waitForSlideSaved(host);
  await host.keyboard.press("Control+z");
  await saved;
  slide = (await readDeck(host)).slides[1];
  expect(image(slide).assetId).toBe(assetId);
  expect(image(slide).assetId).toBe(assetId);

  saved = waitForSlideSaved(host);
  await host.keyboard.press("Control+Shift+z");
  await saved;
  slide = (await readDeck(host)).slides[1];
  expect(slide?.imageId).toBeNull();
  expect(image(slide).assetId).toBeNull();
  expect((await host.request.get(`/api/media/${assetId}`)).status()).toBe(200);
  expect(deletions).toEqual([]);

  await host.getByRole("button", { name: "Present", exact: true }).click();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/);
});

test("another owner cannot associate the first owner's media", async ({ browser }) => {
  const owner = await registerHost(browser, "graphic-media-owner");
  await createDeckWithSlide(owner, "content", "Owner media", { legacyContent: true });
  await expect(owner.getByRole("dialog")).toHaveCount(0);
  await addTextImage(owner);
  await importPhoto(owner, PHOTO_A);
  const assetId = image((await readDeck(owner)).slides[1]).assetId;
  if (!assetId) throw new Error("Missing owner asset");

  const other = await registerHost(browser, "graphic-media-other");
  const privateList = await other.request.get("/api/media/library");
  expect(privateList.status()).toBe(200);
  expect(await privateList.json()).toMatchObject({ items: [], nextCursor: null });
  expect((await other.request.get(`/api/media/${assetId}?thumbnail=320`)).status()).toBe(404);
  const anonymous = await browser.newContext();
  try {
    const anonymousList = await anonymous.request.get(new URL("/api/media/library", other.url()).href);
    expect(anonymousList.status()).toBe(401);
    const anonymousThumbnail = await anonymous.request.get(new URL(`/api/media/${assetId}?thumbnail=320`, other.url()).href);
    expect(anonymousThumbnail.status()).toBe(404);
  } finally {
    await anonymous.close();
  }
  await createDeckWithSlide(other, "content", "Other media", { legacyContent: true });
  await expect(other.getByRole("dialog")).toHaveCount(0);
  await addTextImage(other);
  const otherDeck = await readDeck(other);
  const otherSlide = otherDeck.slides[1];
  const graphic = otherSlide?.data.graphic;
  const target = otherSlide ? image(otherSlide) : null;
  if (!otherSlide || !graphic || !target) throw new Error("Missing other graphic");
  const cookies = await other.context().cookies();
  const cookie = cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
  const response = await other.request.post("/api/trpc/decks.updateSlide?batch=1", {
    headers: { cookie, "content-type": "application/json" },
    data: {
      "0": {
        json: {
          deckId: otherDeck.id,
          slideId: otherSlide.id,
          data: {
            ...otherSlide.data,
            graphic: {
              ...graphic,
              elements: {
                ...graphic.elements,
                [target.id]: { ...target, assetId },
              },
            },
          },
          timerSeconds: otherSlide.timerSeconds,
          imageId: null,
          version: otherSlide.version,
        },
      },
    },
  });
  expect(response.status()).toBe(403);
  const unchanged = (await readDeck(other)).slides[1];
  expect(unchanged?.imageId).toBeNull();
  expect(image(unchanged).assetId).toBeNull();
});

test("present waits for the accepted association save and launches its image", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-media-present");
  await createDeckWithSlide(host, "content", "Graphic media present", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addTextImage(host);
  const deckId = (await readDeck(host)).id;
  let release = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let markSave = () => undefined;
  const saveStarted = new Promise<void>((resolve) => { markSave = resolve; });
  await host.route("**/api/trpc/decks.updateSlide**", async (route) => {
    markSave();
    await gate;
    await route.continue().catch(() => undefined);
  });
  const imported = waitForImport(host);
  await chooseImageFile(host, PHOTO_A);
  await confirmPickerSelection(host);
  expect((await imported).status()).toBe(201);
  await saveStarted;
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
  await host.getByRole("button", { name: "Present", exact: true }).click();
  await host.waitForTimeout(300);
  await expect(host).toHaveURL(/\/presentations\/[^/]+$/);
  release();
  await expect(host).toHaveURL(/\/host\/\d{6}\?sessionId=/, { timeout: 20_000 });
  expect(image((await readDeck(host, deckId)).slides[1]).assetId).toBeTruthy();
});

test("cancelling before target deletion prevents a late association", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-media-delete");
  await createDeckWithSlide(host, "content", "Graphic media delete", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addTextImage(host);
  const deckId = (await readDeck(host)).id;
  let release = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let fetched = () => undefined;
  const fetchedGate = new Promise<void>((resolve) => { fetched = resolve; });
  await host.route("**/api/media", async (route) => {
    if (await continueUnlessPost(route)) return;
    fetched();
    await gate;
    await route.continue().catch(() => undefined);
  });
  const writes: string[] = [];
  host.on("request", (request) => {
    if (request.url().includes("decks.updateSlide")) writes.push(request.url());
  });
  await chooseImageFile(host, PHOTO_A);
  await confirmPickerSelection(host);
  await fetchedGate;
  await host.getByRole("button", { name: "Stop upload", exact: true }).click();
  await cancelAndCloseImagePicker(host);
  const deleted = host.waitForResponse((response) => response.url().includes("decks.deleteSlide") && response.ok());
  await host.getByRole("button", { name: "Delete", exact: true }).nth(1).click();
  await deleted;
  release();
  await host.waitForTimeout(500);
  const deck = await readDeck(host, deckId);
  expect(deck.slides).toHaveLength(1);
  expect(deck.slides[0]?.data.graphic?.schemaVersion).toBe(2);
  expect(writes).toEqual([]);
});

test("back waits for the accepted association save and preserves it", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-media-back");
  await createDeckWithSlide(host, "content", "Graphic media back", { legacyContent: true });
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addTextImage(host);
  const deckId = (await readDeck(host)).id;
  let release = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let markSave = () => undefined;
  const saveStarted = new Promise<void>((resolve) => { markSave = resolve; });
  await host.route("**/api/trpc/decks.updateSlide**", async (route) => {
    markSave();
    await gate;
    await route.continue().catch(() => undefined);
  });
  const imported = waitForImport(host);
  await chooseImageFile(host, PHOTO_A);
  await confirmPickerSelection(host);
  expect((await imported).status()).toBe(201);
  await saveStarted;
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
  await host.getByRole("button", { name: "Back to my decks", exact: true }).click();
  await host.waitForTimeout(300);
  expect(host.url()).toContain(`/presentations/${deckId}`);
  release();
  await expect(host).toHaveURL(/\/presentations$/, { timeout: 20_000 });
  expect(image((await readDeck(host, deckId)).slides[1]).assetId).toBeTruthy();
});
