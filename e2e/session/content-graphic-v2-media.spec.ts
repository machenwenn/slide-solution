import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { mkdir } from "node:fs/promises";
import {
  contentDataFromGraphic,
  contentGraphic,
  currentGraphicDocument,
  parseSlideData,
} from "../../packages/shared/src/index.ts";
import { createDeckWithSlide, registerHost, startSession } from "../support/test-utils";

const PHOTO_A = "e2e/visual/visual.spec.ts-snapshots/login-projector-hd-chromium-linux.png";
const PHOTO_B = "e2e/visual/visual.spec.ts-snapshots/register-projector-hd-chromium-linux.png";

function deckId(page: Page): string {
  const id = new URL(page.url()).pathname.split("/").pop();
  if (!id) throw new Error("Deck id missing");
  return id;
}

function waitForSave(host: Page) {
  return host.waitForResponse((response) => response.url().includes("decks.updateSlide") && response.ok());
}

function graphicFromSlide(slide: { readonly data: unknown }) {
  const data = parseSlideData(slide.data);
  if (data.type !== "content") throw new Error("Content slide expected");
  const graphic = currentGraphicDocument(data.graphic);
  if (!graphic) throw new Error("Current graphic expected");
  return { data, graphic };
}

function imageAsset(slide: { readonly data: unknown }): string {
  const { graphic } = graphicFromSlide(slide);
  const image = Object.values(graphic.elements).find((element) => element.kind === "image");
  if (image?.kind !== "image" || !image.assetId) throw new Error("Image asset missing");
  return image.assetId;
}

async function importPhoto(host: Page, path: string): Promise<void> {
  const imported = host.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/media" && response.request().method() === "POST");
  const saved = waitForSave(host);
  await host.locator("[data-import-image]").click();
  await host.locator("[data-image-file-input]").setInputFiles(path);
  expect((await imported).status()).toBe(201);
  await saved;
  await expect(host.locator("[data-media-picker]")).toHaveCount(0);
}

test("V2 conversion history and frozen multi-media work in the browser", async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await registerHost(browser, "graphic-v2-media", {
    viewport: { width: 1600, height: 900 },
    reducedMotion: "reduce",
  });
  const prisma = new PrismaClient();
  try {
    await createDeckWithSlide(host, "content", "Graphic V2 media", { legacyContent: true });
    await expect(host.getByRole("dialog")).toHaveCount(0);
    const id = deckId(host);
    await host.locator("[data-convert-graphic]").click();
    const convertedToV1 = waitForSave(host);
    await host.locator("[data-graphic-preset='text-image']").click();
    await convertedToV1;
    await host.locator("[data-gesture-id^='image-']").click();
    await importPhoto(host, PHOTO_A);
    const firstSlide = await prisma.slide.findFirstOrThrow({ where: { deckId: id } });
    const firstAsset = imageAsset(firstSlide);
    await importPhoto(host, PHOTO_B);
    const secondSlide = await prisma.slide.findFirstOrThrow({ where: { deckId: id } });
    const secondAsset = imageAsset(secondSlide);
    expect(secondAsset).not.toBe(firstAsset);
    const slideId = secondSlide.id;
    const noted = host.waitForResponse((response) =>
      response.url().includes("decks.updateSpeakerNote") && response.ok());
    await host.locator("#speaker-note").fill("V2 media private note");
    await noted;

    const before = await prisma.slide.findUniqueOrThrow({ where: { id: slideId } });
    const beforeGraphic = graphicFromSlide(before).graphic;
    const beforeIds = Object.keys(beforeGraphic.elements);
    const converted = waitForSave(host);
    await host.locator("[data-convert-graphic-v2]").click();
    await converted;
    await expect(host.locator("[data-gesture-id]").first()).toBeVisible();
    await expect(host.getByRole("combobox", { name: "Object to edit" })).toBeVisible();
    await expect(host.locator("[data-graphic-object-actions]:visible")).toHaveCount(1);
    const v2Row = await prisma.slide.findUniqueOrThrow({ where: { id: slideId } });
    const v2Graphic = graphicFromSlide(v2Row).graphic;
    expect(v2Row.imageId).toBeNull();
    expect(v2Row.version).toBe(before.version + 1);
    expect(v2Graphic.schemaVersion).toBe(2);
    expect(Object.keys(v2Graphic.elements)).toEqual(beforeIds);
    const convertedReferences = await prisma.slideMediaReference.findMany({ where: { slideId } });
    expect(convertedReferences).toHaveLength(1);
    expect(convertedReferences[0]?.mediaId).toBe(secondAsset);

    const undone = waitForSave(host);
    await host.keyboard.press("Control+z");
    await undone;
    const undoneRow = await prisma.slide.findUniqueOrThrow({ where: { id: slideId } });
    expect(undoneRow.imageId).toBe(secondAsset);
    expect(undoneRow.speakerNotes).toBe("V2 media private note");
    expect(graphicFromSlide(undoneRow).graphic.schemaVersion).toBe(1);
    expect(Object.keys(graphicFromSlide(undoneRow).graphic.elements)).toEqual(beforeIds);
    expect(await prisma.slideMediaReference.count({ where: { slideId } })).toBe(0);

    const redone = waitForSave(host);
    await host.keyboard.press("Control+Shift+z");
    await redone;
    const redoneRow = await prisma.slide.findUniqueOrThrow({ where: { id: slideId } });
    const redoneGraphic = graphicFromSlide(redoneRow).graphic;
    expect(redoneRow.imageId).toBeNull();
    expect(redoneGraphic.schemaVersion).toBe(2);
    expect(Object.keys(redoneGraphic.elements)).toEqual(beforeIds);
    expect(await prisma.slideMediaReference.count({ where: { slideId } })).toBe(1);

    if (redoneGraphic.schemaVersion !== 2) throw new Error("V2 redone document missing");
    const template = Object.values(redoneGraphic.elements).find((element) => element.kind === "image");
    if (template?.kind !== "image") throw new Error("V2 image template missing");
    const elements: contentGraphic.GraphicContentV2["elements"] = {
      [template.id]: {
        ...template,
        assetId: secondAsset,
        rect: { x: 80, y: 220, width: 440, height: 248 },
      },
      "shared-b": {
        ...template,
        id: "shared-b",
        assetId: secondAsset,
        rect: { x: 580, y: 220, width: 440, height: 248 },
      },
      "other-a": {
        ...template,
        id: "other-a",
        assetId: firstAsset,
        rect: { x: 1080, y: 220, width: 440, height: 248 },
      },
      "empty-zone": {
        ...template,
        id: "empty-zone",
        assetId: null,
        rect: { x: 580, y: 540, width: 440, height: 248 },
      },
    };
    const elementOrder = Object.keys(elements);
    const readingOrder = [...elementOrder];
    const nextGraphic = contentGraphic.validateGraphicDocument({
      ...redoneGraphic,
      elements,
      elementOrder,
      readingOrder,
    });
    const nextData = contentDataFromGraphic(nextGraphic);
    const expectedReferences = contentGraphic.graphicMediaReferences(nextGraphic);
    await prisma.$transaction(async (tx) => {
      await tx.slide.update({
        where: { id: slideId },
        data: { data: nextData, imageId: null, version: { increment: 1 } },
      });
      await tx.slideMediaReference.deleteMany({ where: { slideId } });
      await tx.slideMediaReference.createMany({
        data: expectedReferences.map((reference) => ({
          slideId,
          elementId: reference.elementId,
          mediaId: reference.assetId,
        })),
      });
    });
    expect(expectedReferences).toHaveLength(3);
    expect(new Set(expectedReferences.map((reference) => reference.assetId)).size).toBe(2);

    await host.reload();
    await expect(host.locator("[data-graphic-object-actions]:visible")).toHaveCount(1);
    const pin = await startSession(host);
    const sessionId = new URL(host.url()).searchParams.get("sessionId");
    if (!sessionId) throw new Error("Session id missing");
    const frozenReferences = await prisma.sessionSlideMediaReference.findMany({
      where: { sessionId },
    });
    expect(frozenReferences).toHaveLength(3);
    expect(new Set(frozenReferences.map((reference) => reference.mediaId)).size).toBe(2);
    const frozenSlide = await prisma.sessionSlide.findUniqueOrThrow({
      where: { sessionId_id: { sessionId, id: slideId } },
    });
    expect(frozenSlide.imageId).toBeNull();
    expect(frozenSlide.mediaId).toBeNull();
    expect(frozenSlide.speakerNotes).toBe("V2 media private note");
    await host.getByRole("button", { name: "Start", exact: true }).click();

    const projector = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
    const headCounts = new Map<string, number>();
    projector.on("request", (request) => {
      if (request.method() !== "HEAD") return;
      const url = new URL(request.url());
      if (!url.pathname.startsWith("/api/media/")) return;
      const assetId = decodeURIComponent(url.pathname.slice("/api/media/".length));
      headCounts.set(assetId, (headCounts.get(assetId) ?? 0) + 1);
    });
    await projector.goto(`/s/${pin}`);
    await expect(projector.locator("[data-media-state='ready']")).toHaveCount(3);
    await expect(projector.locator("[data-media-state='empty']")).toHaveCount(1);
    expect(headCounts.get(secondAsset)).toBe(1);
    expect(headCounts.get(firstAsset)).toBe(1);
    for (const elementId of [template.id, "shared-b", "other-a"]) {
      const image = projector.locator(`[data-element-id="${elementId}"] > img`);
      await expect(image).toBeVisible();
      const box = await image.boundingBox();
      expect(box?.width).toBeGreaterThan(400);
      expect(box?.height).toBeGreaterThan(200);
    }
    await expect(projector.locator('[data-element-id="empty-zone"]')).toHaveAttribute("data-media-state", "empty");
    const proofs = "test-results/content-graphic-acceptance/v2-media";
    await mkdir(proofs, { recursive: true });
    await projector.screenshot({ path: `${proofs}/projector-multi.png`, animations: "disabled" });

    await prisma.deck.delete({ where: { id } });
    expect(await prisma.slideMediaReference.count({ where: { slideId } })).toBe(0);
    expect(await prisma.sessionSlideMediaReference.count({ where: { sessionId } })).toBe(3);
    await projector.reload();
    await expect(projector.locator("[data-media-state='ready']")).toHaveCount(3);
    const historical = await host.request.get(`/api/media/${secondAsset}?host=1&sessionId=${sessionId}`);
    expect(historical.status()).toBe(200);
    await projector.close();
  } finally {
    await prisma.$disconnect();
    await host.context().close();
  }
});
