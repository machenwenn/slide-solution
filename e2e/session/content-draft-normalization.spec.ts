import { expect, test, type Page, type Request } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import {
  contentDataFromGraphic,
  contentGraphic,
  currentGraphicDocument,
  parseSlideData,
  type ContentSlideData,
} from "../../packages/shared/src/index.ts";
import { createDeckWithSlide, registerHost } from "../support/test-utils";

const PHOTO = "e2e/visual/visual.spec.ts-snapshots/login-projector-hd-chromium-linux.png";

interface SlideWrite {
  readonly url: string;
  readonly body: string;
}

interface UpdateSlideWireInput {
  readonly data: unknown;
  readonly imageId?: string | null;
  readonly graphicConversionUndo?: boolean;
  readonly version: number;
}

function deckId(page: Page): string {
  const id = new URL(page.url()).pathname.split("/").pop();
  if (!id) throw new Error("Deck id missing");
  return id;
}

function waitForSave(host: Page) {
  return host.waitForResponse((response) =>
    response.url().includes("decks.updateSlide") && response.ok(),
  );
}

function watchSlideWrites(host: Page): SlideWrite[] {
  const writes: SlideWrite[] = [];
  const listener = (request: Request) => {
    if (request.url().includes("decks.updateSlide")) {
      writes.push({ url: request.url(), body: request.postData() ?? "" });
    }
  };
  host.on("request", listener);
  return writes;
}

function updateInput(write: SlideWrite | undefined): UpdateSlideWireInput {
  if (!write) throw new Error("Slide write missing");
  const payload = JSON.parse(write.body) as Record<string, { readonly json?: UpdateSlideWireInput }>;
  const input = payload["0"]?.json;
  if (!input) throw new Error("Slide mutation input missing");
  return input;
}

function contentData(row: { readonly data: unknown }): ContentSlideData {
  const data = parseSlideData(row.data);
  if (data.type !== "content") throw new Error("Content slide expected");
  return data;
}

function graphicData(row: { readonly data: unknown }) {
  const data = contentData(row);
  const graphic = currentGraphicDocument(data.graphic);
  if (!graphic) throw new Error("Current graphic expected");
  return { data, graphic };
}

async function convertClassicToTextImage(host: Page): Promise<void> {
  await host.locator("[data-convert-graphic]").click();
  const converted = waitForSave(host);
  await host.locator("[data-graphic-preset='text-image']").click();
  await converted;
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

async function addCanonicalContentSlide(host: Page): Promise<void> {
  await host.getByRole("button", { name: "Add slide", exact: true }).click();
  const dialog = host.getByRole("dialog");
  await dialog.locator("button[data-slide-type='content']").click();
  await expect(dialog).toHaveCount(0);
}

test("ready V1 opens as V2 without writes and persists media and history atomically on the first edit", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "content-ready-v1", {
    viewport: { width: 1600, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Ready V1 normalization", { legacyContent: true });
    await convertClassicToTextImage(host);
    await host.locator("[data-gesture-id^='image-']").click();
    await importPhoto(host);
    const noted = host.waitForResponse((response) =>
      response.url().includes("decks.updateSpeakerNote") && response.ok(),
    );
    await host.locator("#speaker-note").fill("Private normalization note");
    await noted;
    await addCanonicalContentSlide(host);

    const id = deckId(host);
    const before = (await prisma.slide.findMany({ where: { deckId: id } })).find((row) =>
      contentData(row).graphic?.schemaVersion === 1,
    );
    if (!before) throw new Error("V1 fixture missing");
    const beforeGraphic = graphicData(before).graphic;
    const beforeIds = Object.keys(beforeGraphic.elements);
    const title = Object.values(beforeGraphic.elements).find((element) => element.role === "title");
    const image = Object.values(beforeGraphic.elements).find((element) => element.kind === "image");
    if (!title || !image || image.kind !== "image" || !image.assetId) {
      throw new Error("V1 title and media fixtures missing");
    }
    const assetId = image.assetId;
    const other = await prisma.slide.findFirstOrThrow({ where: { deckId: id, id: { not: before.id } } });
    const writes = watchSlideWrites(host);

    await host.reload();
    await host.locator(`[data-slide-row="${before.id}"]`).click();
    await expect(host.locator("[data-graphic-object-actions]:visible")).toHaveCount(1);
    await host.locator(`[data-slide-row="${other.id}"]`).click();
    await host.locator(`[data-slide-row="${before.id}"]`).click();
    await expect(host.locator(`[data-gesture-id="${title.id}"]`)).toBeVisible();
    await host.waitForTimeout(1200);
    expect(writes).toHaveLength(0);

    const opened = await prisma.slide.findUniqueOrThrow({ where: { id: before.id } });
    expect(opened.version).toBe(before.version);
    expect(opened.imageId).toBe(assetId);
    expect(opened.speakerNotes).toBe("Private normalization note");
    expect(graphicData(opened).graphic.schemaVersion).toBe(1);
    expect(await prisma.slideMediaReference.count({ where: { slideId: before.id } })).toBe(0);

    await expect(host.locator(`[data-gesture-id="${image.id}"]`)).toHaveAttribute("aria-disabled", "false");
    await host.locator(`[data-graphic-invitation="${title.id}"]`).click();
    const text = host.locator(`[data-graphic-text-input="${title.id}"]`);
    await expect(text).toBeVisible();
    const saved = waitForSave(host);
    await text.fill("Edited canonical title");
    await saved;
    expect(writes).toHaveLength(1);
    const firstInput = updateInput(writes[0]);
    expect(firstInput.imageId).toBeNull();
    expect(firstInput.graphicConversionUndo).toBe(false);
    expect(graphicData(firstInput).graphic.schemaVersion).toBe(2);

    const persisted = await prisma.slide.findUniqueOrThrow({ where: { id: before.id } });
    const persistedGraphic = graphicData(persisted).graphic;
    expect(persisted.version).toBe(before.version + 1);
    expect(persisted.imageId).toBeNull();
    expect(persisted.speakerNotes).toBe("Private normalization note");
    expect(persistedGraphic.schemaVersion).toBe(2);
    expect(Object.keys(persistedGraphic.elements)).toEqual(beforeIds);
    const references = await prisma.slideMediaReference.findMany({ where: { slideId: before.id } });
    expect(references).toHaveLength(1);
    expect(references[0]).toMatchObject({ elementId: image.id, mediaId: assetId });

    const undone = waitForSave(host);
    await host.keyboard.press("Control+z");
    await undone;
    expect(writes).toHaveLength(2);
    const undoneRow = await prisma.slide.findUniqueOrThrow({ where: { id: before.id } });
    expect(undoneRow.imageId).toBeNull();
    expect(graphicData(undoneRow).graphic.schemaVersion).toBe(2);
    expect(await prisma.slideMediaReference.count({ where: { slideId: before.id } })).toBe(1);

    const redone = waitForSave(host);
    await host.keyboard.press("Control+Shift+z");
    await redone;
    expect(writes).toHaveLength(3);
    const redoneRow = await prisma.slide.findUniqueOrThrow({ where: { id: before.id } });
    expect(redoneRow.imageId).toBeNull();
    expect(graphicData(redoneRow).graphic.schemaVersion).toBe(2);
    expect(await prisma.slideMediaReference.count({ where: { slideId: before.id } })).toBe(1);
    for (const write of writes) {
      const input = updateInput(write);
      expect(graphicData(input).graphic.schemaVersion).toBe(2);
      expect(input.graphicConversionUndo).toBe(false);
    }
  } finally {
    await prisma.$disconnect();
  }
});

test("surface-layout shows a read-only candidate while explicit classic editing and conversion remain available", async ({ browser }) => {
  const host = await registerHost(browser, "content-surface-review", {
    viewport: { width: 1600, height: 900 },
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Surface review", { legacyContent: true });
    let saved = waitForSave(host);
    await host.getByRole("main").getByRole("textbox", { name: "Title", exact: true }).fill("Classic title");
    await saved;
    saved = waitForSave(host);
    await host.getByRole("textbox", { name: "Body", exact: true }).fill("Classic body");
    await saved;
    const id = deckId(host);
    const before = await prisma.slide.findFirstOrThrow({ where: { deckId: id } });
    const writes = watchSlideWrites(host);

    await host.reload();
    await expect(host.locator("[data-content-review='surface-layout']").first()).toBeVisible();
    await expect(host.locator("[data-graphic-object-actions]:visible")).toHaveCount(1);
    await expect(host.locator("[data-add-graphic-text]").first()).toBeDisabled();
    await expect(host.locator("[data-gesture-id^='legacy-title-']")).toHaveAttribute("aria-disabled", "true");
    const body = host.getByRole("textbox", { name: "Body", exact: true });
    await expect(body).toBeEnabled();
    await expect(body).toHaveValue("Classic body");
    await host.waitForTimeout(1200);
    expect(writes).toHaveLength(0);
    expect(contentData(await prisma.slide.findUniqueOrThrow({ where: { id: before.id } })).graphic).toBeUndefined();

    saved = waitForSave(host);
    await body.fill("Explicit classic edit");
    await saved;
    expect(writes).toHaveLength(1);
    const edited = await prisma.slide.findUniqueOrThrow({ where: { id: before.id } });
    expect(contentData(edited)).toMatchObject({
      title: "Classic title",
      body: "Explicit classic edit",
    });
    expect(contentData(edited).graphic).toBeUndefined();
    expect(contentData(updateInput(writes[0])).graphic).toBeUndefined();

    await host.locator("[data-convert-graphic]").click();
    saved = waitForSave(host);
    await host.locator("[data-graphic-preset='title']").click();
    await saved;
    expect(writes).toHaveLength(2);
    expect(graphicData(await prisma.slide.findUniqueOrThrow({ where: { id: before.id } })).graphic.schemaVersion).toBe(1);
  } finally {
    await prisma.$disconnect();
  }
});

test("image-layout keeps the classic source and alias without a candidate or opening write", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "content-image-review", {
    viewport: { width: 1600, height: 900 },
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Image review", { legacyContent: true });
    await convertClassicToTextImage(host);
    await host.locator("[data-gesture-id^='image-']").click();
    await importPhoto(host);
    const id = deckId(host);
    const seeded = await prisma.slide.findFirstOrThrow({ where: { deckId: id } });
    const assetId = seeded.imageId;
    if (!assetId) throw new Error("Classic image fixture missing");
    await prisma.slide.update({
      where: { id: seeded.id },
      data: {
        data: { type: "content", title: "Classic image", body: "Classic body" },
        version: { increment: 1 },
      },
    });
    const before = await prisma.slide.findUniqueOrThrow({ where: { id: seeded.id } });
    const writes = watchSlideWrites(host);

    await host.reload();
    await expect(host.locator("[data-content-review='image-layout']").first()).toBeVisible();
    await expect(host.locator("[data-graphic-object-actions]:visible")).toHaveCount(0);
    await expect(host.getByRole("textbox", { name: "Body", exact: true })).toBeEnabled();
    await expect(host.locator("[data-convert-graphic]")).toBeVisible();
    await host.waitForTimeout(1200);
    expect(writes).toHaveLength(0);
    const opened = await prisma.slide.findUniqueOrThrow({ where: { id: before.id } });
    expect(opened.version).toBe(before.version);
    expect(opened.imageId).toBe(assetId);
    expect(contentData(opened)).toMatchObject({ title: "Classic image" });
    expect(contentData(opened).graphic).toBeUndefined();

    await host.locator("[data-convert-graphic]").click();
    await expect(host.getByRole("heading", { name: "Choose a graphic model" })).toBeVisible();
    await host.getByRole("button", { name: "Back", exact: true }).click();
    await host.waitForTimeout(700);
    expect(writes).toHaveLength(0);
  } finally {
    await prisma.$disconnect();
  }
});

test("derived-fields blocks candidate normalization but keeps explicit V1 source editing enabled", async ({ browser }) => {
  const host = await registerHost(browser, "content-derived-review", {
    viewport: { width: 1600, height: 900 },
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Derived fields review", { legacyContent: true });
    const base = contentGraphic.createGraphicPreset("title", {
      labels: { title: "Title", subtitle: "Subtitle" },
      createId: (role) => role,
    });
    const template = base.elements.title;
    if (template?.kind !== "text") throw new Error("Title template missing");
    const graphic = contentGraphic.validateGraphic({
      ...base,
      elements: {
        ...base.elements,
        extra: {
          ...template,
          id: "extra",
          role: "quote",
          paragraphs: [{ segments: [{ text: "Additional", bold: false, italic: false }] }],
        },
      },
      elementOrder: [...base.elementOrder, "extra"],
    });
    const id = deckId(host);
    const seeded = await prisma.slide.findFirstOrThrow({ where: { deckId: id } });
    await prisma.slide.update({
      where: { id: seeded.id },
      data: { data: contentDataFromGraphic(graphic), imageId: null, version: { increment: 1 } },
    });
    const before = await prisma.slide.findUniqueOrThrow({ where: { id: seeded.id } });
    const writes = watchSlideWrites(host);

    await host.reload();
    await expect(host.locator("[data-content-review='derived-fields']").first()).toBeVisible();
    await expect(host.locator("[data-graphic-object-actions]:visible")).toHaveCount(1);
    await expect(host.locator("[data-add-graphic-text]").first()).toBeDisabled();
    await expect(host.locator("[data-convert-graphic-v2]")).toBeDisabled();
    await host.getByRole("combobox", { name: "Object to edit" }).selectOption("title");
    const sourceText = host.locator("[data-graphic-text-input='title']");
    await expect(sourceText).toBeEnabled();
    await expect(sourceText).toHaveValue("Title");
    await host.waitForTimeout(1200);
    expect(writes).toHaveLength(0);
    expect(graphicData(await prisma.slide.findUniqueOrThrow({ where: { id: before.id } })).graphic.schemaVersion).toBe(1);

    const saved = waitForSave(host);
    await sourceText.fill("Explicit V1 title");
    await saved;
    expect(writes).toHaveLength(1);
    const edited = await prisma.slide.findUniqueOrThrow({ where: { id: before.id } });
    expect(edited.version).toBe(before.version + 1);
    expect(graphicData(edited).graphic.schemaVersion).toBe(1);
    expect(graphicData(updateInput(writes[0])).graphic.schemaVersion).toBe(1);
  } finally {
    await prisma.$disconnect();
  }
});

test("conversion-failed preserves the editable classic source without inventing a candidate", async ({ browser }) => {
  const host = await registerHost(browser, "content-conversion-failed", {
    viewport: { width: 1600, height: 900 },
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Conversion failed review", { legacyContent: true });
    const bodyText = Array.from({ length: 201 }, () => "x").join("\n");
    const saved = waitForSave(host);
    await host.getByRole("textbox", { name: "Body", exact: true }).fill(bodyText);
    await saved;
    const id = deckId(host);
    const before = await prisma.slide.findFirstOrThrow({ where: { deckId: id } });
    const writes = watchSlideWrites(host);

    await host.reload();
    await expect(host.locator("[data-content-review='conversion-failed']").first()).toBeVisible();
    await expect(host.locator("[data-graphic-object-actions]:visible")).toHaveCount(0);
    await expect(host.getByRole("textbox", { name: "Body", exact: true })).toHaveValue(bodyText);
    await host.waitForTimeout(1200);
    expect(writes).toHaveLength(0);
    const opened = await prisma.slide.findUniqueOrThrow({ where: { id: before.id } });
    expect(opened.version).toBe(before.version);
    expect(contentData(opened)).toMatchObject({ body: bodyText });
    expect(contentData(opened).graphic).toBeUndefined();
  } finally {
    await prisma.$disconnect();
  }
});

test("deleting and undoing a review slide restores its raw source rather than the candidate", async ({ browser }) => {
  const host = await registerHost(browser, "content-review-restore", {
    viewport: { width: 1600, height: 900 },
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Review restore", { legacyContent: true });
    let saved = waitForSave(host);
    await host.getByRole("main").getByRole("textbox", { name: "Title", exact: true }).fill("Raw title");
    await saved;
    saved = waitForSave(host);
    await host.getByRole("textbox", { name: "Body", exact: true }).fill("Raw body");
    await saved;
    const id = deckId(host);
    const writes = watchSlideWrites(host);
    await host.reload();
    await expect(host.locator("[data-content-review='surface-layout']").first()).toBeVisible();
    await host.waitForTimeout(700);
    expect(writes).toHaveLength(0);

    const deleted = host.waitForResponse((response) =>
      response.url().includes("decks.deleteSlide") && response.ok(),
    );
    await host.getByRole("button", { name: "Delete", exact: true }).first().click();
    await deleted;
    await expect(host.locator("[data-slide-row]")).toHaveCount(0);
    const restored = host.waitForResponse((response) =>
      response.url().includes("decks.restoreSlide") && response.ok(),
    );
    await host.keyboard.press("Control+z");
    await restored;
    await expect(host.locator("[data-slide-row]")).toHaveCount(1);
    await expect(host.getByRole("textbox", { name: "Body", exact: true })).toHaveValue("Raw body");
    const rows = await prisma.slide.findMany({ where: { deckId: id } });
    expect(rows).toHaveLength(1);
    const restoredRow = rows[0];
    if (!restoredRow) throw new Error("Restored slide missing");
    expect(contentData(restoredRow)).toMatchObject({ title: "Raw title", body: "Raw body" });
    expect(contentData(restoredRow).graphic).toBeUndefined();
    expect(writes).toHaveLength(0);
  } finally {
    await prisma.$disconnect();
  }
});
