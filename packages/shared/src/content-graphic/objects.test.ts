import { describe, expect, it } from "vitest";
import { convertGraphicV1ToV2 } from "./conversion";
import {
  createEmptyGraphicV2,
  deleteGraphicElement,
  duplicateGraphicElement,
  insertGraphicImage,
  insertGraphicText,
  recenterGraphicElement,
} from "./objects";
import { createGraphicPreset } from "./presets";
import { graphicContentV2Schema } from "./document-v2";

describe("free graphic object operations", () => {
  it("creates a valid empty version 2 composition", () => {
    expect(createEmptyGraphicV2()).toEqual({
      schemaVersion: 2,
      background: "#FFFFFF",
      elements: {},
      elementOrder: [],
      readingOrder: [],
    });
  });

  it("centers insertions, cascades exact overlaps, and preserves independent orders", () => {
    const blank = createEmptyGraphicV2();
    const first = insertGraphicText(blank, "text-a");
    expect(first.elementId).toBe("text-a");
    expect(first.graphic.elements["text-a"]).toMatchObject({
      kind: "text",
      role: "text",
      rect: { x: 480, y: 390, width: 640, height: 120 },
      rotation: 0,
      paragraphs: [{ segments: [] }],
    });
    const second = insertGraphicText(first.graphic, "text-b");
    expect(second.graphic.elements["text-b"]?.rect).toEqual({
      x: 504,
      y: 414,
      width: 640,
      height: 120,
    });
    const emptyImage = insertGraphicImage(second.graphic, "image-a");
    expect(emptyImage.graphic.elementOrder).toEqual(["image-a", "text-a", "text-b"]);
    expect(emptyImage.graphic.readingOrder).toEqual(["text-a", "text-b", "image-a"]);
    const photo = insertGraphicImage(emptyImage.graphic, "image-b", {
      assetId: "media-a",
      width: 1600,
      height: 900,
    });
    expect(photo.graphic.elements["image-b"]).toMatchObject({
      assetId: "media-a",
      alt: "",
      fit: "contain",
      focal: { x: 0.5, y: 0.5 },
      rect: { x: 400, y: 225, width: 800, height: 450 },
    });
    expect(photo.graphic.elementOrder).toEqual(["image-a", "image-b", "text-a", "text-b"]);
    expect(photo.graphic.readingOrder).toEqual(["text-a", "text-b", "image-a", "image-b"]);
    expect(() => graphicContentV2Schema.parse(photo.graphic)).not.toThrow();
  });

  it("preserves image ratio within the insertion box", () => {
    const result = insertGraphicImage(createEmptyGraphicV2(), "portrait", {
      assetId: "media-portrait",
      width: 1080,
      height: 1920,
    });
    const image = result.graphic.elements.portrait;
    expect(image?.rect.width).toBeCloseTo(281.25);
    expect(image?.rect.height).toBeCloseTo(500);
  });

  it("duplicates content and media with a fresh identity and adjacent orders", () => {
    const inserted = insertGraphicImage(createEmptyGraphicV2(), "image-a", {
      assetId: "media-a",
      width: 1600,
      height: 900,
    });
    const duplicated = duplicateGraphicElement(inserted.graphic, "image-a", "image-copy");
    expect(duplicated.elementId).toBe("image-copy");
    expect(duplicated.graphic.elements["image-copy"]).toMatchObject({
      id: "image-copy",
      assetId: "media-a",
      rect: { x: 424, y: 249, width: 800, height: 450 },
    });
    expect(duplicated.graphic.elementOrder).toEqual(["image-a", "image-copy"]);
    expect(duplicated.graphic.readingOrder).toEqual(["image-a", "image-copy"]);
    expect(duplicated.graphic.elements["image-a"]).toEqual(inserted.graphic.elements["image-a"]);
    expect(() => graphicContentV2Schema.parse(duplicated.graphic)).not.toThrow();
    expect(() => duplicateGraphicElement(duplicated.graphic, "image-a", "image-a")).toThrow(/identity/i);
  });

  it("does not copy a linked quote ownership reference", () => {
    const preset = createGraphicPreset("quote", {
      labels: { quote: "Quote", attribution: "Author" },
      createId: (role) => role,
    });
    const graphic = convertGraphicV1ToV2(preset);
    const duplicated = duplicateGraphicElement(graphic, "quote", "quote-copy");
    expect(duplicated.graphic.elements["quote-copy"]).toMatchObject({
      id: "quote-copy",
      role: "quote",
      rotation: 0,
    });
    expect(duplicated.graphic.elements["quote-copy"]?.kind === "text" &&
      duplicated.graphic.elements["quote-copy"].linkedQuote).toBeUndefined();
    expect(duplicated.graphic.elements.quote).toEqual(graphic.elements.quote);
    expect(() => graphicContentV2Schema.parse(duplicated.graphic)).not.toThrow();
  });

  it("deletes objects from both orders and removes a dangling quote link", () => {
    const preset = createGraphicPreset("quote", {
      labels: { quote: "Quote", attribution: "Author" },
      createId: (role) => role,
    });
    const graphic = convertGraphicV1ToV2(preset);
    const next = deleteGraphicElement(graphic, "attribution");
    expect(next.elements.attribution).toBeUndefined();
    expect(next.elementOrder).toEqual(["quote"]);
    expect(next.readingOrder).toEqual(["quote"]);
    expect(next.elements.quote?.kind === "text" && next.elements.quote.linkedQuote).toBeUndefined();
    expect(() => graphicContentV2Schema.parse(next)).not.toThrow();
    expect(deleteGraphicElement(next, "quote").elements).toEqual({});
  });

  it("recenters without changing size or rotation and returns identity for a no-op", () => {
    const inserted = insertGraphicText(createEmptyGraphicV2(), "text-a");
    const insertedElement = inserted.graphic.elements["text-a"];
    if (!insertedElement) throw new Error("Inserted text missing");
    expect(recenterGraphicElement(inserted.graphic, "text-a")).toBe(inserted.graphic);
    const moved = {
      ...inserted.graphic,
      elements: {
        ...inserted.graphic.elements,
        "text-a": {
          ...insertedElement,
          rect: { x: 20, y: 30, width: 640, height: 120 },
          rotation: 45,
        },
      },
    };
    const next = recenterGraphicElement(moved, "text-a");
    expect(next.elements["text-a"]).toMatchObject({
      rect: { x: 480, y: 390, width: 640, height: 120 },
      rotation: 45,
    });
  });

  it("enforces element and image capacities before writing", () => {
    let graphic = createEmptyGraphicV2();
    for (let index = 0; index < 32; index += 1) {
      graphic = insertGraphicText(graphic, `text-${index}`).graphic;
    }
    expect(() => insertGraphicText(graphic, "text-overflow")).toThrow(/32/);

    graphic = createEmptyGraphicV2();
    for (let index = 0; index < 8; index += 1) {
      graphic = insertGraphicImage(graphic, `image-${index}`).graphic;
    }
    expect(() => insertGraphicImage(graphic, "image-overflow")).toThrow(/8/);
    expect(() => duplicateGraphicElement(graphic, "image-0", "image-copy")).toThrow(/8/);
  });
});
