import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { createDeckWithSlide, registerHost } from "../support/test-utils";

const PHOTO_A = "e2e/visual/visual.spec.ts-snapshots/login-phone-chromium-linux.png";

interface GraphicImage {
  id: string;
  kind: string;
  assetId: string | null;
  alt: string;
  fit: string;
  focal: { x: number; y: number };
}

interface DeckSlide {
  id: string;
  data: {
    type: string;
    graphic?: { elements: Record<string, GraphicImage> };
  };
  imageId: string | null;
  version: number;
  timerSeconds: number | null;
}

interface DeckResponse {
  id: string;
  ownerId: string;
  slides: DeckSlide[];
}

interface LibraryItem {
  assetId: string;
  mime: string;
  width: number;
  height: number;
  createdAt: string;
}

interface LibraryResponse {
  items: LibraryItem[];
  nextCursor: string | null;
}

async function cookieHeader(host: Page): Promise<string> {
  const cookies = await host.context().cookies();
  return cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ");
}

async function readDeck(host: Page, deckId = new URL(host.url()).pathname.split("/").pop()): Promise<DeckResponse> {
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

function waitForLibrary(host: Page) {
  return host.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/media/library" && response.ok(),
  );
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

async function createGraphicDeck(host: Page, title: string): Promise<void> {
  await createDeckWithSlide(host, "content", title);
  await expect(host.getByRole("dialog")).toHaveCount(0);
  await addTextImage(host);
}

async function backToDecks(host: Page): Promise<void> {
  await host.getByRole("button", { name: "Back to my decks", exact: true }).click();
  await expect(host).toHaveURL(/\/presentations$/);
}

async function importPhoto(host: Page, path = PHOTO_A): Promise<void> {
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

async function openLibrary(host: Page): Promise<LibraryResponse> {
  await host.locator("[data-import-image]").click();
  const listed = waitForLibrary(host);
  await host.getByRole("tab", { name: "My images", exact: true }).click();
  const response = await listed;
  await expect(host.locator("[data-media-picker]")).toBeVisible();
  return await response.json() as LibraryResponse;
}

function graphicImage(slide: DeckSlide | undefined): GraphicImage {
  const image = Object.values(slide?.data.graphic?.elements ?? {}).find((element) => element.kind === "image");
  if (!image) throw new Error("Missing graphic image");
  return image;
}

async function deleteDeck(host: Page, deckId: string): Promise<void> {
  const response = await host.request.post("/api/trpc/decks.delete?batch=1", {
    headers: { cookie: await cookieHeader(host), "content-type": "application/json" },
    data: { "0": { json: { id: deckId } } },
  });
  expect(response.status()).toBe(200);
}

async function ownerMedia(prisma: PrismaClient, ownerId: string) {
  const records = await prisma.media.findMany({
    where: { ownerId },
    select: { id: true, size: true },
  });
  return { count: records.length, bytes: records.reduce((total, record) => total + record.size, 0) };
}

async function seedMedia(
  prisma: PrismaClient,
  input: { id: string; ownerId: string; ownerDeckId: string; createdAt: Date; size: number },
): Promise<void> {
  const root = process.env.MEDIA_STORAGE_DIR;
  if (!root) throw new Error("Missing isolated media storage");
  await mkdir(root, { recursive: true });
  const storageKey = randomUUID();
  await copyFile(PHOTO_A, join(root, storageKey));
  await prisma.media.create({
    data: {
      id: input.id,
      path: storageKey,
      storageKey,
      mime: "image/png",
      size: input.size,
      width: 390,
      height: 844,
      state: "ready",
      ownerId: input.ownerId,
      ownerDeckId: input.ownerDeckId,
      createdAt: input.createdAt,
    },
  });
}

test("library reuse across decks preserves identity and quota, current selection and removal history", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-library-reuse");
  await createGraphicDeck(host, "Library source A");
  await importPhoto(host);
  const deckA = await readDeck(host);
  const assetId = graphicImage(deckA.slides[1]).assetId;
  if (!assetId) throw new Error("Missing source asset");
  const prisma = new PrismaClient();
  try {
    const media = await prisma.media.findUniqueOrThrow({ where: { id: assetId } });
    if (!media.ownerId) throw new Error("Missing media owner");
    const ownerId = media.ownerId;
    const before = await ownerMedia(prisma, ownerId);
    let uploads = 0;
    let mutations = 0;
    host.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path === "/api/media" && request.method() === "POST") uploads += 1;
      if (request.url().includes("decks.updateSlide")) mutations += 1;
    });

    await backToDecks(host);
    await createGraphicDeck(host, "Library target B");
    const firstPage = await openLibrary(host);
    expect(firstPage.items.map((item) => item.assetId)).toContain(assetId);
    const card = host.locator(`[data-library-image='${assetId}']`);
    await expect(card).toBeVisible();
    await expect(card.locator("img")).toHaveAttribute("src", /thumbnail=320/);
    await expect.poll(() => card.locator("img").evaluate((image: HTMLImageElement) =>
      image.complete && image.naturalWidth > 0 && image.naturalWidth <= 320,
    )).toBe(true);
    const saved = waitForSave(host);
    await card.locator("button").first().click();
    await saved;
    await expect(host.locator("[data-media-picker]")).toHaveCount(0);
    const deckB = await readDeck(host);
    expect(deckB.slides[1]?.imageId).toBe(assetId);
    expect(graphicImage(deckB.slides[1]).assetId).toBe(assetId);
    expect(graphicImage((await readDeck(host, deckA.id)).slides[1]).assetId).toBe(assetId);
    expect(await ownerMedia(prisma, ownerId)).toEqual(before);
    expect(uploads).toBe(0);

    await openLibrary(host);
    const beforeCurrent = (await readDeck(host)).slides[1];
    const mutationsBeforeCurrent = mutations;
    await host.locator(`[data-library-image='${assetId}'] button`).first().click();
    await expect(host.locator("[data-media-picker]")).toHaveCount(0);
    const afterCurrent = (await readDeck(host)).slides[1];
    expect(afterCurrent).toEqual(beforeCurrent);
    expect(mutations).toBe(mutationsBeforeCurrent);

    let removed = waitForSave(host);
    await host.locator("[data-remove-image]").click();
    await removed;
    expect((await readDeck(host)).slides[1]?.imageId).toBeNull();
    removed = waitForSave(host);
    await host.keyboard.press("Control+z");
    await removed;
    expect((await readDeck(host)).slides[1]?.imageId).toBe(assetId);
    removed = waitForSave(host);
    await host.keyboard.press("Control+Shift+z");
    await removed;
    expect((await readDeck(host)).slides[1]?.imageId).toBeNull();
    expect(await ownerMedia(prisma, ownerId)).toEqual(before);
    expect((await host.request.get(`/api/media/${assetId}`)).status()).toBe(200);
    expect(uploads).toBe(0);
  } finally {
    await prisma.$disconnect();
  }
});

test("media remains reusable after its source deck is deleted", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-library-deleted-source");
  await createGraphicDeck(host, "Library deleted source");
  await importPhoto(host);
  const source = await readDeck(host);
  const assetId = graphicImage(source.slides[1]).assetId;
  if (!assetId) throw new Error("Missing source asset");
  const prisma = new PrismaClient();
  try {
    const before = await prisma.media.findUniqueOrThrow({ where: { id: assetId } });
    if (!before.ownerId) throw new Error("Missing media owner");
    await deleteDeck(host, source.id);
    await host.goto("/presentations");
    await createGraphicDeck(host, "Library after source deletion");
    let uploads = 0;
    host.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/media" && request.method() === "POST") uploads += 1;
    });
    await openLibrary(host);
    const saved = waitForSave(host);
    await host.locator(`[data-library-image='${assetId}'] button`).first().click();
    await saved;
    const target = await readDeck(host);
    expect(target.slides[1]?.imageId).toBe(assetId);
    expect(graphicImage(target.slides[1]).assetId).toBe(assetId);
    const after = await prisma.media.findUniqueOrThrow({ where: { id: assetId } });
    expect(after.ownerDeckId).toBeNull();
    expect(after.ownerId).toBe(before.ownerId);
    expect(await ownerMedia(prisma, before.ownerId)).toEqual({ count: 1, bytes: before.size });
    expect(uploads).toBe(0);
  } finally {
    await prisma.$disconnect();
  }
});

test("dialog keyboard, focus, backdrop and multi-file guards do not mutate the deck", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-library-accessibility");
  await createGraphicDeck(host, "Library accessible dialog");
  await importPhoto(host);
  const before = (await readDeck(host)).slides[1];
  let uploads = 0;
  host.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/media" && request.method() === "POST") uploads += 1;
  });

  const trigger = host.locator("[data-import-image]");
  await trigger.click();
  const dialog = host.locator("[data-media-picker]");
  await expect(dialog).toBeVisible();
  await expect(host.getByRole("tab")).toHaveCount(2);
  await expect(host.locator("[data-picker-tab='upload']")).toBeFocused();
  await host.keyboard.press("Control+z");
  await expect(dialog).toBeVisible();
  await host.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect((await readDeck(host)).slides[1]).toEqual(before);

  await trigger.click();
  await host.keyboard.press("ArrowRight");
  await expect(host.locator("[data-picker-tab='library']")).toHaveAttribute("aria-selected", "true");
  await expect(host.locator("[data-picker-tab='library']")).toBeFocused();
  await host.keyboard.press("Home");
  await expect(host.locator("[data-picker-tab='upload']")).toHaveAttribute("aria-selected", "true");
  await host.keyboard.press("End");
  await expect(host.locator("[data-picker-tab='library']")).toHaveAttribute("aria-selected", "true");
  for (let index = 0; index < 8; index += 1) {
    await host.keyboard.press("Tab");
    expect(await host.evaluate(() => Boolean(document.activeElement?.closest("[data-media-picker]")))).toBe(true);
  }
  await host.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await trigger.click();
  await expect(host.locator("[data-picker-tab='upload']")).toHaveAttribute("aria-selected", "true");
  await host.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(8)], "one.png", { type: "image/png" }));
    transfer.items.add(new File([new Uint8Array(8)], "two.png", { type: "image/png" }));
    document.querySelector("[data-upload-image]")?.dispatchEvent(new DragEvent("drop", {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
    }));
  });
  await expect(host.getByText("Drop one image at a time", { exact: true })).toBeVisible();
  expect(uploads).toBe(0);
  await host.mouse.click(3, 3);
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect((await readDeck(host)).slides[1]).toEqual(before);

  await host.locator("[data-graphic-object-selector]").selectOption("");
  await expect(host.locator("[data-import-image]")).toHaveCount(0);
  await host.locator("[data-gesture-id^='image-']").dblclick();
  await expect(host.locator("[data-media-picker]")).toBeVisible();
  await expect(host.locator("[data-picker-tab='upload']")).toHaveAttribute("aria-selected", "true");
  await host.keyboard.press("Escape");
});

test("50 same-date media paginate without loss or duplicates when a newer import arrives", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-library-pagination");
  await createGraphicDeck(host, "Library pagination");
  const deck = await readDeck(host);
  const prisma = new PrismaClient();
  try {
    const size = (await stat(PHOTO_A)).size;
    const createdAt = new Date("2026-12-25T12:00:00.000Z");
    const prefix = randomUUID();
    const mediaId = (index: number) => `${prefix}-page-${String(index).padStart(2, "0")}`;
    for (let index = 0; index < 50; index += 1) {
      await seedMedia(prisma, {
        id: mediaId(index),
        ownerId: deck.ownerId,
        ownerDeckId: deck.id,
        createdAt,
        size,
      });
    }

    const first = await openLibrary(host);
    expect(first.items).toHaveLength(24);
    expect(first.items[0]?.assetId).toBe(mediaId(49));
    expect(first.items[23]?.assetId).toBe(mediaId(26));
    expect(first.nextCursor).toBeTruthy();
    for (const item of first.items) {
      expect(item).not.toHaveProperty("storageKey");
      expect(item).not.toHaveProperty("path");
      expect(item).not.toHaveProperty("ownerId");
    }
    await expect(host.locator("[data-library-image]")).toHaveCount(24);

    await seedMedia(prisma, {
      id: mediaId(50),
      ownerId: deck.ownerId,
      ownerDeckId: deck.id,
      createdAt: new Date("2026-12-25T13:00:00.000Z"),
      size,
    });
    const secondResponse = waitForLibrary(host);
    await host.getByRole("button", { name: "Show more", exact: true }).click();
    const second = await (await secondResponse).json() as LibraryResponse;
    expect(second.items).toHaveLength(24);
    expect(second.items[0]?.assetId).toBe(mediaId(25));
    expect(second.items[23]?.assetId).toBe(mediaId(2));
    await expect(host.locator("[data-library-image]")).toHaveCount(48);

    const thirdResponse = waitForLibrary(host);
    await host.getByRole("button", { name: "Show more", exact: true }).click();
    const third = await (await thirdResponse).json() as LibraryResponse;
    expect(third.items.map((item) => item.assetId)).toEqual([mediaId(1), mediaId(0)]);
    expect(third.nextCursor).toBeNull();
    await expect(host.locator("[data-library-image]")).toHaveCount(50);
    await expect(host.getByText("No more images", { exact: true })).toBeVisible();
    const ids = await host.locator("[data-library-image]").evaluateAll((cards) =>
      cards.map((card) => card.getAttribute("data-library-image")),
    );
    expect(new Set(ids).size).toBe(50);
    expect(ids).not.toContain(mediaId(50));

    await host.getByRole("button", { name: "Close", exact: true }).click();
    const reopened = await openLibrary(host);
    expect(reopened.items).toHaveLength(24);
    expect(reopened.items[0]?.assetId).toBe(mediaId(50));
    await expect(host.locator("[data-library-image]")).toHaveCount(24);
  } finally {
    await prisma.$disconnect();
  }
});
