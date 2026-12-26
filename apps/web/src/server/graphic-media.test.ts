import type { Prisma } from "@prisma/client";
import {
  contentDataFromGraphic,
  contentGraphic,
  type ContentSlideData,
} from "@slide-solution/shared";
import { describe, expect, it, vi } from "vitest";
import {
  sameSlideMediaReferences,
  slideMediaAssetIds,
  slideMediaReferences,
  syncSlideMediaReferences,
} from "./graphic-media";

function fixture(): ContentSlideData {
  const base = contentGraphic.convertGraphicV1ToV2(contentGraphic.createGraphicPreset("title", {
    labels: { title: "Title", subtitle: "Body" },
    createId: (role) => role,
  }));
  const image = contentGraphic.convertGraphicV1ToV2(contentGraphic.createGraphicPreset("text-image", {
    labels: { imageAlt: "Image" },
    createId: (role) => role,
  })).elements.image;
  if (image?.kind !== "image") throw new Error("Missing image fixture");
  const elements: contentGraphic.GraphicContentV2["elements"] = { ...base.elements };
  const elementOrder = [...base.elementOrder];
  const readingOrder = [...base.readingOrder];
  for (const [id, assetId] of [
    ["a", "media-x"],
    ["b", "media-x"],
    ["empty", null],
    ["c", "media-y"],
  ] as const) {
    elements[id] = { ...image, id, assetId };
    elementOrder.push(id);
    readingOrder.push(id);
  }
  return contentDataFromGraphic({ ...base, elements, elementOrder, readingOrder });
}

describe("graphic media references", () => {
  it("keeps paint order and repeated assets while deduplicating lookup IDs", () => {
    const data = fixture();
    expect(slideMediaReferences(data)).toEqual([
      { elementId: "a", mediaId: "media-x" },
      { elementId: "b", mediaId: "media-x" },
      { elementId: "c", mediaId: "media-y" },
    ]);
    expect(slideMediaAssetIds(data, null)).toEqual(["media-x", "media-y"]);
    expect(sameSlideMediaReferences(
      slideMediaReferences(data),
      [...slideMediaReferences(data)].reverse(),
    )).toBe(true);
    expect(sameSlideMediaReferences(
      [{ elementId: "a", mediaId: "media-x" }, { elementId: "a", mediaId: "media-x" }],
      [{ elementId: "a", mediaId: "media-x" }, { elementId: "a", mediaId: "media-x" }],
    )).toBe(false);
  });

  it("writes only removed and changed relations", async () => {
    const findMany = vi.fn().mockResolvedValue([
      { elementId: "a", mediaId: "media-x" },
      { elementId: "b", mediaId: "media-old" },
      { elementId: "removed", mediaId: "media-z" },
    ]);
    const deleteMany = vi.fn().mockResolvedValue({ count: 2 });
    const createMany = vi.fn().mockResolvedValue({ count: 2 });
    const tx = {
      slideMediaReference: { findMany, deleteMany, createMany },
    } as unknown as Prisma.TransactionClient;
    await syncSlideMediaReferences(tx, "slide", fixture());
    expect(deleteMany).toHaveBeenCalledWith({
      where: { slideId: "slide", elementId: { in: ["b", "removed"] } },
    });
    expect(createMany).toHaveBeenCalledWith({
      data: [
        { slideId: "slide", elementId: "b", mediaId: "media-x" },
        { slideId: "slide", elementId: "c", mediaId: "media-y" },
      ],
    });
  });
});
