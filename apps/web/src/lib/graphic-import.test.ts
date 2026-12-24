import { describe, expect, it } from "vitest";
import { contentGraphic } from "@slide-solution/shared";
import { importResponseIsCurrent, patchGraphicImageElement } from "./graphic-import";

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
});
