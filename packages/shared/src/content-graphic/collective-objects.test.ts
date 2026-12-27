import { describe, expect, it } from "vitest";
import {
  createEmptyGraphicV2,
  deleteGraphicElements,
  duplicateGraphicElements,
  graphicContentV2Schema,
  insertGraphicImage,
  insertGraphicText,
} from "./index";

describe("collective graphic object operations", () => {
  it("duplicates a selection with fresh ids, stable adjacent orders and a common offset", () => {
    const first = insertGraphicText(createEmptyGraphicV2(), "text-a", { text: "A" });
    const second = insertGraphicText(first.graphic, "text-b", { text: "B" });
    const image = insertGraphicImage(second.graphic, "image-a");
    const result = duplicateGraphicElements(image.graphic, ["text-a", "image-a"], ["text-copy", "image-copy"]);
    expect(result.sourceToElementId).toEqual({ "text-a": "text-copy", "image-a": "image-copy" });
    expect(result.graphic.elementOrder).toEqual(["image-a", "image-copy", "text-a", "text-copy", "text-b"]);
    expect(result.graphic.readingOrder).toEqual(["text-a", "text-copy", "text-b", "image-a", "image-copy"]);
    for (const [sourceId, copyId] of [["text-a", "text-copy"], ["image-a", "image-copy"]] as const) {
      expect(result.graphic.elements[copyId]?.rect).toEqual({
        ...image.graphic.elements[sourceId]?.rect,
        x: (image.graphic.elements[sourceId]?.rect.x ?? 0) + 24,
        y: (image.graphic.elements[sourceId]?.rect.y ?? 0) + 24,
      });
    }
    expect(() => graphicContentV2Schema.parse(result.graphic)).not.toThrow();
  });

  it("enforces projected capacities and deletes a deduplicated selection", () => {
    let full = createEmptyGraphicV2();
    for (let index = 0; index < 31; index += 1) full = insertGraphicText(full, `text-${index}`).graphic;
    expect(() => duplicateGraphicElements(full, ["text-0", "text-1"], ["copy-a", "copy-b"])).toThrow(/32/);
    let images = createEmptyGraphicV2();
    for (let index = 0; index < 7; index += 1) images = insertGraphicImage(images, `image-${index}`).graphic;
    expect(() => duplicateGraphicElements(images, ["image-0", "image-1"], ["copy-a", "copy-b"])).toThrow(/8/);
    const first = insertGraphicText(createEmptyGraphicV2(), "a");
    const second = insertGraphicText(first.graphic, "b");
    const third = insertGraphicText(second.graphic, "c");
    const deleted = deleteGraphicElements(third.graphic, ["a", "c", "a"]);
    expect(Object.keys(deleted.elements)).toEqual(["b"]);
    expect(deleted.elementOrder).toEqual(["b"]);
    expect(deleted.readingOrder).toEqual(["b"]);
  });
});
