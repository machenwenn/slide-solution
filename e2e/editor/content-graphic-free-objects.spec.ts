import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { mkdir } from "node:fs/promises";
import {
  contentDataFromGraphic,
  contentGraphic,
  currentGraphicDocument,
  parseSlideData,
} from "../../packages/shared/src/index.ts";
import { createDeckWithSlide, registerHost, startSession, waitForSlideSaved } from "../support/test-utils";

const PHOTO_A = "e2e/visual/visual.spec.ts-snapshots/login-projector-hd-chromium-linux.png";
const PHOTO_B = "e2e/visual/visual.spec.ts-snapshots/register-projector-hd-chromium-linux.png";

function deckId(page: Page): string {
  const id = new URL(page.url()).pathname.split("/").pop();
  if (!id) throw new Error("Deck id missing");
  return id;
}


function visibleAction(host: Page, selector: string) {
  return host.locator(`${selector}:visible`);
}

async function setRect(
  host: Page,
  elementId: string,
  rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): Promise<void> {
  await host.getByRole("combobox", { name: "Object to edit" }).selectOption(elementId);
  for (const field of ["x", "y", "width", "height"] as const) {
    const input = host.locator(`[data-graphic-number-field='${elementId}.${field}']:visible`);
    const value = String(rect[field]);
    if (await input.inputValue() === value) continue;
    const saved = waitForSlideSaved(host);
    await input.fill(value);
    await saved;
  }
}

async function createBlankComposition(host: Page): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  await dialog.locator("[data-graphic-models]").click();
  const created = host.waitForResponse((response) => response.url().includes("decks.addSlide") && response.ok());
  await dialog.locator('[data-content-layout="blank"]').click();
  await created;
  await expect(dialog).toHaveCount(0);
}

async function latestSlide(prisma: PrismaClient, id: string) {
  return prisma.slide.findFirstOrThrow({ where: { deckId: id }, orderBy: { position: "desc" } });
}

function graphicOf(slide: { readonly data: unknown }): contentGraphic.GraphicContentV2 {
  const data = parseSlideData(slide.data);
  if (data.type !== "content") throw new Error("Content slide expected");
  const graphic = currentGraphicDocument(data.graphic);
  if (graphic?.schemaVersion !== 2) throw new Error("Version 2 graphic expected");
  return graphic;
}

async function relationSnapshot(prisma: PrismaClient, slideId: string) {
  const rows = await prisma.slideMediaReference.findMany({
    where: { slideId },
    orderBy: { elementId: "asc" },
  });
  return rows.map((row) => ({ elementId: row.elementId, mediaId: row.mediaId }));
}

async function addText(host: Page, value: string): Promise<string> {
  const created = waitForSlideSaved(host);
  await visibleAction(host, "[data-add-graphic-text]").click();
  await created;
  const input = host.locator("[data-graphic-text-input]:visible");
  await expect(input).toBeFocused();
  const saved = waitForSlideSaved(host);
  await input.fill(value);
  await saved;
  const elementId = await input.getAttribute("data-graphic-text-input");
  if (!elementId) throw new Error("Created text id missing");
  return elementId;
}

async function addEmptyImage(host: Page): Promise<string> {
  const created = waitForSlideSaved(host);
  await visibleAction(host, "[data-add-graphic-empty-image]").click();
  await created;
  return host.getByRole("combobox", { name: "Object to edit" }).inputValue();
}

async function addPhoto(host: Page, path: string): Promise<string> {
  const imported = host.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/media" && response.request().method() === "POST");
  const created = waitForSlideSaved(host);
  await visibleAction(host, "[data-add-graphic-image]").click();
  await host.locator("[data-image-file-input]").setInputFiles(path);
  await host.locator("[data-picker-confirm]").click();
  expect((await imported).status()).toBe(201);
  await created;
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
  return host.getByRole("combobox", { name: "Object to edit" }).inputValue();
}

async function replacePhoto(host: Page, path: string): Promise<void> {
  const imported = host.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/media" && response.request().method() === "POST");
  const saved = waitForSlideSaved(host);
  await visibleAction(host, "[data-import-image]").click();
  await host.locator("[data-image-file-input]").setInputFiles(path);
  await host.locator("[data-picker-confirm]").click();
  expect((await imported).status()).toBe(201);
  await saved;
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
}

async function duplicateSelected(host: Page): Promise<string> {
  const saved = waitForSlideSaved(host);
  await visibleAction(host, "[data-duplicate-graphic-element]").click();
  await saved;
  return host.getByRole("combobox", { name: "Object to edit" }).inputValue();
}

async function undo(host: Page): Promise<void> {
  const saved = waitForSlideSaved(host);
  await host.keyboard.press("Control+z");
  await saved;
}

async function redo(host: Page): Promise<void> {
  const saved = waitForSlideSaved(host);
  await host.keyboard.press("Control+Shift+z");
  await saved;
}

test("free V2 objects persist composition, media relations, and exact history", async ({ browser }) => {
  test.setTimeout(180_000);
  const host = await registerHost(browser, "graphic-free-objects", {
    viewport: { width: 1600, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Free V2 objects", { legacyContent: true });
    await expect(host.getByRole("dialog")).toHaveCount(0);
    const id = deckId(host);
    await createBlankComposition(host);
    let row = await latestSlide(prisma, id);
    const slideId = row.id;
    expect(graphicOf(row).elements).toEqual({});
    expect(row.imageId).toBeNull();

    const noted = host.waitForResponse((response) =>
      response.url().includes("decks.updateSpeakerNote") && response.ok());
    await host.locator("#speaker-note").fill("Free object private note");
    await noted;

    const textA = await addText(host, "Hello 和 😀");
    const textB = await addText(host, "Second text");
    const textC = await addText(host, "Third text");
    const photoA = await addPhoto(host, PHOTO_A);
    const photoB = await addPhoto(host, PHOTO_B);
    const empty = await addEmptyImage(host);
    expect(new Set([textA, textB, textC, photoA, photoB, empty]).size).toBe(6);
    await setRect(host, empty, { x: 1280, y: 340, width: 280, height: 203 });
    await expect(host.locator(`[data-graphic-invitation='${empty}']`)).toBeVisible();

    row = await latestSlide(prisma, id);
    const composed = graphicOf(row);
    expect(Object.keys(composed.elements)).toHaveLength(6);
    expect(Object.values(composed.elements).filter((element) => element.kind === "text")).toHaveLength(3);
    expect(Object.values(composed.elements).filter((element) => element.kind === "image")).toHaveLength(3);
    expect(composed.elementOrder).toEqual([photoA, photoB, empty, textA, textB, textC]);
    expect(composed.readingOrder).toEqual([textA, textB, textC, photoA, photoB, empty]);
    expect(await relationSnapshot(prisma, slideId)).toHaveLength(2);

    await host.getByRole("combobox", { name: "Object to edit" }).selectOption(photoB);
    let saved = waitForSlideSaved(host);
    await host.locator("[data-image-fit]:visible").selectOption("cover");
    await saved;
    saved = waitForSlideSaved(host);
    await host.locator("[data-image-alt]:visible").fill("Source alt");
    await saved;
    const beforeDuplicate = graphicOf(await latestSlide(prisma, id));
    const beforeDuplicateRelations = await relationSnapshot(prisma, slideId);

    const copy = await duplicateSelected(host);
    expect(copy).not.toBe(photoB);
    const duplicated = graphicOf(await latestSlide(prisma, id));
    const source = duplicated.elements[photoB];
    const copied = duplicated.elements[copy];
    expect(source?.rect).toBeDefined();
    expect(copied).toMatchObject({
      id: copy,
      assetId: source?.kind === "image" ? source.assetId : null,
      fit: "cover",
      alt: "Source alt",
    });
    if (source && copied) {
      expect(copied.rect.x).toBe(source.rect.x + 24);
      expect(copied.rect.y).toBe(source.rect.y + 24);
    }
    expect(duplicated.elementOrder.indexOf(copy)).toBe(duplicated.elementOrder.indexOf(photoB) + 1);
    expect(duplicated.readingOrder.indexOf(copy)).toBe(duplicated.readingOrder.indexOf(photoB) + 1);
    const duplicatedRelations = await relationSnapshot(prisma, slideId);
    expect(duplicatedRelations).toHaveLength(3);
    expect(new Set(duplicatedRelations.map((reference) => reference.mediaId)).size).toBe(2);

    await replacePhoto(host, PHOTO_A);
    const replaced = graphicOf(await latestSlide(prisma, id));
    expect(replaced.elements[copy]).toMatchObject({
      fit: "cover",
      focal: { x: 0.5, y: 0.5 },
      alt: "",
      rect: copied?.rect,
    });
    const replacedRelations = await relationSnapshot(prisma, slideId);
    expect(replacedRelations).toHaveLength(3);

    saved = waitForSlideSaved(host);
    await visibleAction(host, "[data-recenter-graphic-element]").click();
    await saved;
    const recentered = graphicOf(await latestSlide(prisma, id));
    const recenteredRelations = await relationSnapshot(prisma, slideId);
    const recenteredCopy = recentered.elements[copy];
    expect(recenteredCopy?.rect.x).toBe((1600 - (recenteredCopy?.rect.width ?? 0)) / 2);
    expect(recenteredCopy?.rect.y).toBe((900 - (recenteredCopy?.rect.height ?? 0)) / 2);

    await undo(host);
    expect(graphicOf(await latestSlide(prisma, id))).toEqual(replaced);
    expect(await relationSnapshot(prisma, slideId)).toEqual(replacedRelations);
    await undo(host);
    expect(graphicOf(await latestSlide(prisma, id))).toEqual(duplicated);
    expect(await relationSnapshot(prisma, slideId)).toEqual(duplicatedRelations);
    await undo(host);
    expect(graphicOf(await latestSlide(prisma, id))).toEqual(beforeDuplicate);
    expect(await relationSnapshot(prisma, slideId)).toEqual(beforeDuplicateRelations);

    await redo(host);
    expect(graphicOf(await latestSlide(prisma, id))).toEqual(duplicated);
    await redo(host);
    expect(graphicOf(await latestSlide(prisma, id))).toEqual(replaced);
    expect(await relationSnapshot(prisma, slideId)).toEqual(replacedRelations);
    await redo(host);
    expect(graphicOf(await latestSlide(prisma, id))).toEqual(recentered);
    expect(await relationSnapshot(prisma, slideId)).toEqual(recenteredRelations);
    expect((await latestSlide(prisma, id)).speakerNotes).toBe("Free object private note");

    await setRect(host, textA, { x: 80, y: 80, width: 600, height: 120 });
    await setRect(host, textB, { x: 80, y: 240, width: 600, height: 120 });
    await setRect(host, textC, { x: 80, y: 400, width: 600, height: 120 });
    await setRect(host, photoA, { x: 760, y: 80, width: 360, height: 203 });
    await setRect(host, photoB, { x: 1160, y: 80, width: 360, height: 203 });
    await setRect(host, copy, { x: 760, y: 340, width: 360, height: 203 });
    await setRect(host, empty, { x: 1160, y: 340, width: 360, height: 203 });

    await host.reload();
    await host.locator(`[data-slide-row='${slideId}']`).first().click();
    await expect(host.locator("[data-graphic-viewport='true'] [data-element-id]")).toHaveCount(7);
    const proofs = "test-results/content-graphic-acceptance/free-objects";
    await mkdir(proofs, { recursive: true });
    await host.getByRole("combobox", { name: "Object to edit" }).selectOption(empty);
    await expect(host.locator(`[data-graphic-invitation='${empty}']`)).toBeVisible();
    await host.screenshot({ path: `${proofs}/editor.png`, animations: "disabled" });
    const pin = await startSession(host);
    await host.getByRole("button", { name: "Start", exact: true }).click();
    await host.getByRole("button", { name: "Next", exact: true }).click();
    const projector = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
    await projector.goto(`/s/${pin}`);
    await expect(projector.locator("[data-element-id]")).toHaveCount(7);
    await expect(projector.locator("[data-media-state='ready']")).toHaveCount(3);
    await expect(projector.locator("[data-media-state='empty']")).toHaveCount(1);
    await expect(projector.locator("[data-graphic-object-actions]")).toHaveCount(0);
    await expect(projector.locator("[data-gesture-id]")).toHaveCount(0);
    await projector.screenshot({ path: `${proofs}/composition.png`, animations: "disabled" });
    await projector.close();
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("canceling image creation and deleting the last object preserve exact history", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-free-object-delete", {
    viewport: { width: 1600, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Free V2 object deletion", { legacyContent: true });
    await expect(host.getByRole("dialog")).toHaveCount(0);
    const id = deckId(host);
    await createBlankComposition(host);
    const row = await latestSlide(prisma, id);
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });

    await visibleAction(host, "[data-add-graphic-image]").click();
    await expect(host.locator("[data-media-picker]")).toBeVisible();
    await host.getByRole("button", { name: "Close", exact: true }).click();
    await expect(host.locator("[data-media-picker]")).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(graphicOf(await latestSlide(prisma, id)).elements).toEqual({});

    const elementId = await addEmptyImage(host);
    const inserted = graphicOf(await latestSlide(prisma, id));
    const saved = waitForSlideSaved(host);
    await visibleAction(host, "[data-delete-graphic-element]").click();
    await saved;
    const deleted = graphicOf(await latestSlide(prisma, id));
    expect(deleted.elements).toEqual({});
    expect(deleted.elementOrder).toEqual([]);
    expect(deleted.readingOrder).toEqual([]);

    await undo(host);
    expect(graphicOf(await latestSlide(prisma, id))).toEqual(inserted);
    expect(graphicOf(await latestSlide(prisma, id)).elements[elementId]).toBeDefined();
    await redo(host);
    expect(graphicOf(await latestSlide(prisma, id))).toEqual(deleted);

    const photoId = await addPhoto(host, PHOTO_A);
    const photoGraphic = graphicOf(await latestSlide(prisma, id));
    const photo = photoGraphic.elements[photoId];
    if (photo?.kind !== "image" || !photo.assetId) throw new Error("Created photo missing");
    const assetId = photo.assetId;
    const removed = waitForSlideSaved(host);
    await visibleAction(host, "[data-delete-graphic-element]").click();
    await removed;
    expect(await relationSnapshot(prisma, row.id)).toEqual([]);
    expect(await prisma.media.findUnique({ where: { id: assetId } })).not.toBeNull();
    await undo(host);
    expect(await relationSnapshot(prisma, row.id)).toHaveLength(1);
    expect(graphicOf(await latestSlide(prisma, id)).elements[photoId]).toMatchObject({ assetId });
    expect(row.imageId).toBeNull();
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("deleting the target slide prevents a late image association", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-free-object-late-import", {
    viewport: { width: 1600, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Free V2 late import", { legacyContent: true });
    await expect(host.getByRole("dialog")).toHaveCount(0);
    const id = deckId(host);
    await createBlankComposition(host);
    const row = await latestSlide(prisma, id);
    let release = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let markFetched = () => undefined;
    const fetched = new Promise<void>((resolve) => { markFetched = resolve; });
    await host.route("**/api/media", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      markFetched();
      await gate;
      await route.continue().catch(() => undefined);
    });
    const writes: string[] = [];
    host.on("request", (request) => {
      if (request.url().includes("decks.updateSlide")) writes.push(request.url());
    });

    await visibleAction(host, "[data-add-graphic-image]").click();
    await host.locator("[data-image-file-input]").setInputFiles(PHOTO_A);
    await host.locator("[data-picker-confirm]").click();
    await fetched;
    await host.getByRole("button", { name: "Stop upload", exact: true }).click();
    await host.locator("[data-media-picker]").getByRole("button", { name: "Cancel", exact: true }).click();
    const deleted = host.waitForResponse((response) =>
      response.url().includes("decks.deleteSlide") && response.ok());
    await host.getByRole("button", { name: "Delete", exact: true }).nth(1).click();
    await deleted;
    release();
    await host.waitForTimeout(500);

    const slides = await prisma.slide.findMany({ where: { deckId: id }, orderBy: { position: "asc" } });
    expect(slides).toHaveLength(1);
    expect(slides[0]?.id).not.toBe(row.id);
    const original = parseSlideData(slides[0]?.data);
    expect(original.type).toBe("content");
    if (original.type === "content") expect(original.graphic?.schemaVersion).toBe(2);
    expect(writes).toEqual([]);
    expect(await relationSnapshot(prisma, row.id)).toEqual([]);
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});

test("object limits disable actions with localized reasons", async ({ browser }) => {
  const host = await registerHost(browser, "graphic-free-object-limits", {
    viewport: { width: 1600, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Free V2 object limits", { legacyContent: true });
    await expect(host.getByRole("dialog")).toHaveCount(0);
    const id = deckId(host);
    await createBlankComposition(host);
    const row = await latestSlide(prisma, id);
    let graphic = graphicOf(row);
    for (let index = 0; index < 32; index += 1) {
      graphic = contentGraphic.insertGraphicText(graphic, `text-${index}`).graphic;
    }
    await prisma.slide.update({
      where: { id: row.id },
      data: { data: contentDataFromGraphic(graphic), version: { increment: 1 } },
    });
    await host.reload();
    await host.locator(`[data-slide-row='${row.id}']`).first().click();
    await expect(visibleAction(host, "[data-add-graphic-text]")).toBeDisabled();
    await expect(host.locator("p:visible").filter({ hasText: "The 32-object limit has been reached." })).toBeVisible();

    graphic = contentGraphic.createEmptyGraphicV2();
    for (let index = 0; index < 8; index += 1) {
      graphic = contentGraphic.insertGraphicImage(graphic, `image-${index}`).graphic;
    }
    await prisma.slide.update({
      where: { id: row.id },
      data: { data: contentDataFromGraphic(graphic), version: { increment: 1 } },
    });
    await host.reload();
    await host.locator(`[data-slide-row='${row.id}']`).first().click();
    await expect(visibleAction(host, "[data-add-graphic-image]")).toBeDisabled();
    await expect(visibleAction(host, "[data-add-graphic-empty-image]")).toBeDisabled();
    await expect(visibleAction(host, "[data-add-graphic-text]")).toBeEnabled();
    await expect(host.locator("p:visible").filter({ hasText: "The 8-image-zone limit has been reached." })).toBeVisible();
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});
