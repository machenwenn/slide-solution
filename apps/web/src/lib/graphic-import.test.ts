import { describe, expect, it } from "vitest";
import { contentGraphic } from "@slide-solution/shared";
import {
  associateGraphicImage,
  importResponseIsCurrent,
  patchGraphicImageElement,
  removeGraphicImage,
} from "./graphic-import";

function preset() {
  return contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "Title", text: "Body", imageAlt: "Alt" },
    createId: (role) => role,
  });
}

describe("graphic image association", () => {
  it("patches only the target image and preserves stable identities and other objects", () => {
    const graphic = preset();
    const next = patchGraphicImageElement(graphic, "image", {
      assetId: "media-1",
      alt: "New alt",
      fit: "cover",
      focal: { x: 0.25, y: 0.75 },
    });
    expect(next.elements.image).toMatchObject({
      id: "image",
      assetId: "media-1",
      alt: "New alt",
      fit: "cover",
      focal: { x: 0.25, y: 0.75 },
    });
    expect(next.elements.title).toBe(graphic.elements.title);
    expect(next.elements.text).toBe(graphic.elements.text);
    expect(next.elementOrder).toBe(graphic.elementOrder);
    expect(() => contentGraphic.validateGraphic(next)).not.toThrow();
    const original = graphic.elements.image;
    if (original?.kind !== "image") throw new Error("Missing original image");
    expect(original.assetId).toBeNull();
  });

  it("replaces media with centered focal and no inherited alt while preserving geometry and fit", () => {
    const graphic = preset();
    const image = graphic.elements.image;
    if (image?.kind !== "image") throw new Error("Missing image");
    const customized = {
      ...graphic,
      elements: {
        ...graphic.elements,
        image: {
          ...image,
          assetId: "media-old",
          alt: "Old description",
          fit: "cover" as const,
          focal: { x: 0.2, y: 0.8 },
          rect: { x: 10, y: 20, width: 300, height: 200 },
        },
      },
    };
    const next = associateGraphicImage(customized, "image", "media-new");
    expect(next.elements.image).toMatchObject({
      assetId: "media-new",
      alt: "",
      fit: "cover",
      focal: { x: 0.5, y: 0.5 },
      rect: { x: 10, y: 20, width: 300, height: 200 },
    });
    const removed = removeGraphicImage(next, "image");
    expect(removed.elements.image).toMatchObject({
      assetId: null,
      alt: "",
      fit: "cover",
      focal: { x: 0.5, y: 0.5 },
      rect: { x: 10, y: 20, width: 300, height: 200 },
    });
  });

  it("accepts only the current mounted import generation and target", () => {
    const current = {
      mounted: true,
      generation: 2,
      currentGeneration: 2,
      target: "deck:slide:image",
      currentTarget: "deck:slide:image",
    };
    expect(importResponseIsCurrent(current)).toBe(true);
    expect(importResponseIsCurrent({ ...current, mounted: false })).toBe(false);
    expect(importResponseIsCurrent({ ...current, generation: 1 })).toBe(false);
    expect(importResponseIsCurrent({ ...current, currentTarget: "deck:other:image" })).toBe(false);
  });

  it("preserves version 2 rotation, fit, and orders when replacing media", () => {
    const preset = contentGraphic.createGraphicPreset("text-image", {
      labels: { title: "Title", text: "Body", imageAlt: "Alt" },
      createId: (role) => role,
    });
    const graphic = contentGraphic.convertGraphicV1ToV2(preset);
    const image = graphic.elements.image;
    if (image?.kind !== "image") throw new Error("Missing image");
    const rotated = {
      ...graphic,
      elements: {
        ...graphic.elements,
        image: { ...image, rotation: 30, fit: "cover" as const, assetId: "media-old" },
      },
    };
    const next = associateGraphicImage(rotated, "image", "media-new");
    expect(next.elements.image).toMatchObject({
      assetId: "media-new",
      rotation: 30,
      fit: "cover",
      focal: { x: 0.5, y: 0.5 },
      alt: "",
    });
    expect(next.elementOrder).toEqual(rotated.elementOrder);
    expect(next.readingOrder).toEqual(rotated.readingOrder);
    const removed = removeGraphicImage(next, "image");
    expect(removed.elements.image).toMatchObject({
      id: "image",
      assetId: null,
      rotation: 30,
      fit: "cover",
    });
    expect(removed.elementOrder).toEqual(rotated.elementOrder);
    expect(removed.readingOrder).toEqual(rotated.readingOrder);
    expect(() => contentGraphic.validateGraphicDocument(next)).not.toThrow();
    expect(() => contentGraphic.validateGraphicDocument(removed)).not.toThrow();
  });
});
