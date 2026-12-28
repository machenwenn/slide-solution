import { expect, test, type Page, type Request } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import {
  contentDataFromGraphic,
  contentGraphic,
  currentGraphicDocument,
  parseSlideData,
  type ContentSlideData,
} from "../../packages/shared/src/index.ts";
import { addGraphicSlide, createDeckWithSlide, registerHost } from "../support/test-utils";

const PHOTO = "e2e/visual/visual.spec.ts-snapshots/login-projector-hd-chromium-linux.png";

interface SlideWrite {
  readonly url: string;
  readonly body: string;
}

interface UpdateSlideWireInput {
  readonly data: unknown;
  readonly imageId?: string | null;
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

function imageAsset(row: { readonly data: unknown }): string {
  const { graphic } = graphicData(row);
  const image = Object.values(graphic.elements).find((element) => element.kind === "image");
  if (image?.kind !== "image" || !image.assetId) throw new Error("Image asset missing");
  return image.assetId;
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

async function replaceWithClassic(
  prisma: PrismaClient,
  slideId: string,
  data: ContentSlideData,
  imageId: string | null,
) {
  return prisma.$transaction(async (tx) => {
    await tx.slideMediaReference.deleteMany({ where: { slideId } });
    return tx.slide.update({
      where: { id: slideId },
      data: { data, imageId, version: { increment: 1 } },
    });
  });
}

async function replaceWithReadyV1(
  prisma: PrismaClient,
  row: { readonly id: string; readonly data: unknown },
  assetId: string,
) {
  const current = graphicData(row).graphic;
  if (current.schemaVersion !== 2) throw new Error("Canonical fixture expected");
  const ids = new Map<string, string>();
  for (const element of Object.values(current.elements)) {
    if (element.kind === "image") ids.set("image", element.id);
    else if (element.role === "title" || element.role === "text") ids.set(element.role, element.id);
  }
  const historical = contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "", text: "", imageAlt: "" },
    createId: (role) => ids.get(role) ?? `${role}-historical`,
  });
  const imageEntry = Object.entries(historical.elements).find(([, element]) => element.kind === "image");
  if (!imageEntry) throw new Error("V1 image fixture missing");
  const [imageKey, image] = imageEntry;
  if (image.kind !== "image") throw new Error("V1 image fixture missing");
  const graphic = contentGraphic.validateGraphic({
    ...historical,
    elements: { ...historical.elements, [imageKey]: { ...image, assetId } },
  });
  return replaceWithClassic(prisma, row.id, contentDataFromGraphic(graphic), assetId);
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
    await addGraphicSlide(host, "text-image");
    await host.locator("[data-gesture-id^='image-']").click();
    await importPhoto(host);
    const noted = host.waitForResponse((response) =>
      response.url().includes("decks.updateSpeakerNote") && response.ok(),
    );
    await host.locator("#speaker-note").fill("Private normalization note");
    await noted;

    const id = deckId(host);
    const canonical = await prisma.slide.findFirstOrThrow({ where: { deckId: id, position: 1 } });
    const assetId = imageAsset(canonical);
    const before = await replaceWithReadyV1(prisma, canonical, assetId);
    const beforeGraphic = graphicData(before).graphic;
    const beforeIds = Object.keys(beforeGraphic.elements);
    const title = Object.values(beforeGraphic.elements).find((element) => element.role === "title");
    const image = Object.values(beforeGraphic.elements).find((element) => element.kind === "image");
    if (!title || !image || image.kind !== "image" || !image.assetId) {
      throw new Error("V1 title and media fixtures missing");
    }
    const other = await prisma.slide.findFirstOrThrow({ where: { deckId: id, position: 0 } });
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
    expect(firstInput).not.toHaveProperty("graphicConversionUndo");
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
      expect(input).not.toHaveProperty("graphicConversionUndo");
    }
  } finally {
    await prisma.$disconnect();
  }
});

test("surface-layout shows a read-only candidate and classic source without conversion controls", async ({ browser }) => {
  const host = await registerHost(browser, "content-surface-review", {
    viewport: { width: 1600, height: 900 },
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Surface review", { legacyContent: true });
    const id = deckId(host);
    const seeded = await prisma.slide.findFirstOrThrow({ where: { deckId: id } });
    const before = await replaceWithClassic(prisma, seeded.id, {
      type: "content",
      title: "Classic title",
      body: "Classic body",
    }, null);
    const writes = watchSlideWrites(host);

    await host.reload();
    await expect(host.locator("[data-content-review='surface-layout']").first()).toBeVisible();
    await expect(host.locator("[data-graphic-object-actions]:visible")).toHaveCount(1);
    await expect(host.locator("[data-add-graphic-text]").first()).toBeDisabled();
    await expect(host.locator("[data-gesture-id^='legacy-title-']")).toHaveAttribute("aria-disabled", "true");
    const body = host.getByRole("textbox", { name: "Body", exact: true });
    await expect(body).toBeDisabled();
    await expect(body).toHaveValue("Classic body");
    await expect(host.getByRole("main").getByRole("textbox", { name: "Title", exact: true })).toBeDisabled();
    await expect(host.locator("[data-convert-graphic]")).toHaveCount(0);
    await expect(host.locator("[data-convert-graphic-v2]")).toHaveCount(0);
    await host.waitForTimeout(1200);
    expect(writes).toHaveLength(0);
    const opened = await prisma.slide.findUniqueOrThrow({ where: { id: before.id } });
    expect(opened.version).toBe(before.version);
    expect(contentData(opened)).toMatchObject({ title: "Classic title", body: "Classic body" });
    expect(contentData(opened).graphic).toBeUndefined();
  } finally {
    await prisma.$disconnect();
  }
});

test("image-layout keeps the classic source and alias read-only without a candidate or opening write", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "content-image-review", {
    viewport: { width: 1600, height: 900 },
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Image review", { legacyContent: true });
    await addGraphicSlide(host, "text-image");
    await host.locator("[data-gesture-id^='image-']").click();
    await importPhoto(host);
    const id = deckId(host);
    const canonical = await prisma.slide.findFirstOrThrow({ where: { deckId: id, position: 1 } });
    const assetId = imageAsset(canonical);
    const before = await replaceWithClassic(prisma, canonical.id, {
      type: "content",
      title: "Classic image",
      body: "Classic body",
    }, assetId);
    const writes = watchSlideWrites(host);

    await host.reload();
    await host.locator(`[data-slide-row="${before.id}"]`).click();
    await expect(host.locator("[data-content-review='image-layout']").first()).toBeVisible();
    await expect(host.locator("[data-graphic-object-actions]:visible")).toHaveCount(0);
    await expect(host.getByRole("textbox", { name: "Body", exact: true })).toBeDisabled();
    await expect(host.locator("[data-convert-graphic]")).toHaveCount(0);
    await host.waitForTimeout(1200);
    expect(writes).toHaveLength(0);
    const opened = await prisma.slide.findUniqueOrThrow({ where: { id: before.id } });
    expect(opened.version).toBe(before.version);
    expect(opened.imageId).toBe(assetId);
    expect(contentData(opened)).toMatchObject({ title: "Classic image" });
    expect(contentData(opened).graphic).toBeUndefined();
  } finally {
    await prisma.$disconnect();
  }
});

test("derived-fields blocks candidate normalization and keeps the V1 source read-only", async ({ browser }) => {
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
    const before = await replaceWithClassic(prisma, seeded.id, contentDataFromGraphic(graphic), null);
    const writes = watchSlideWrites(host);

    await host.reload();
    await expect(host.locator("[data-content-review='derived-fields']").first()).toBeVisible();
    await expect(host.locator("[data-graphic-object-actions]:visible")).toHaveCount(1);
    await expect(host.locator("[data-add-graphic-text]").first()).toBeDisabled();
    await expect(host.locator("[data-convert-graphic-v2]")).toHaveCount(0);
    await host.getByRole("combobox", { name: "Object to edit" }).selectOption("title");
    const sourceText = host.locator("[data-graphic-text-input='title']");
    await expect(sourceText).toBeDisabled();
    await expect(sourceText).toHaveValue("Title");
    await host.waitForTimeout(1200);
    expect(writes).toHaveLength(0);
    const opened = await prisma.slide.findUniqueOrThrow({ where: { id: before.id } });
    expect(opened.version).toBe(before.version);
    expect(graphicData(opened).graphic.schemaVersion).toBe(1);
  } finally {
    await prisma.$disconnect();
  }
});

test("conversion-failed preserves the read-only classic source without inventing a candidate", async ({ browser }) => {
  const host = await registerHost(browser, "content-conversion-failed", {
    viewport: { width: 1600, height: 900 },
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Conversion failed review", { legacyContent: true });
    const bodyText = Array.from({ length: 201 }, () => "x").join("\n");
    const id = deckId(host);
    const seeded = await prisma.slide.findFirstOrThrow({ where: { deckId: id } });
    const before = await replaceWithClassic(prisma, seeded.id, {
      type: "content",
      title: "Classic",
      body: bodyText,
    }, null);
    const writes = watchSlideWrites(host);

    await host.reload();
    await expect(host.locator("[data-content-review='conversion-failed']").first()).toBeVisible();
    await expect(host.locator("[data-graphic-object-actions]:visible")).toHaveCount(0);
    await expect(host.getByRole("textbox", { name: "Body", exact: true })).toBeDisabled();
    await expect(host.getByRole("textbox", { name: "Body", exact: true })).toHaveValue(bodyText);
    await expect(host.locator("[data-convert-graphic]")).toHaveCount(0);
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
    const id = deckId(host);
    const seeded = await prisma.slide.findFirstOrThrow({ where: { deckId: id } });
    await replaceWithClassic(prisma, seeded.id, {
      type: "content",
      title: "Raw title",
      body: "Raw body",
    }, null);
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
    const body = host.getByRole("textbox", { name: "Body", exact: true });
    await expect(body).toBeDisabled();
    await expect(body).toHaveValue("Raw body");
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
