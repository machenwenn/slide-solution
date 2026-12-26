import { describe, expect, it } from "vitest";
import graphicV1TitleFixture from "./fixtures/graphic-v1-title.json";
import graphicV2CompositionFixture from "./fixtures/graphic-v2-composition.json";
import {
  contentDataFromGraphic,
  contentGraphicFieldSchema,
  currentGraphicDocument,
  deriveContentLegacyFields,
} from "../slides/content";
import { createGraphicPreset } from "./presets";
import { graphicPaintOrder } from "./order";
import {
  convertGraphicV1ToV2,
  graphicContentV2Schema,
  graphicMediaReferences,
  validateGraphicDocument,
  type GraphicContentV1,
  type GraphicContentV2,
  type GraphicContentV2Element,
  type GraphicContentV2ImageElement,
  type GraphicContentV2TextElement,
  type GraphicTextElement,
} from "./index";

function text(
  id: string,
  role: GraphicTextElement["role"] = "text",
  value = id,
): GraphicContentV2TextElement {
  return {
    id,
    kind: "text" as const,
    role,
    rect: { x: 20, y: 30, width: 400, height: 100 },
    paragraphs: [{ segments: [{ text: value, bold: false, italic: false }] }],
    fontSize: 32,
    color: "#282E3E",
    align: "left" as const,
    fontFamily: "dm-sans" as const,
    lineHeight: 1.2,
    rotation: 0,
  };
}

function image(id: string, assetId: string | null = null): GraphicContentV2ImageElement {
  return {
    id,
    kind: "image" as const,
    role: "image" as const,
    rect: { x: 500, y: 100, width: 640, height: 360 },
    assetId,
    alt: "",
    fit: "contain" as const,
    focal: { x: 0.5, y: 0.5 },
    rotation: 0,
  };
}

function document(
  elements: Record<string, GraphicContentV2Element>,
  order = Object.keys(elements),
): GraphicContentV2 {
  return {
    schemaVersion: 2,
    background: "#FFFFFF",
    elements,
    elementOrder: order,
    readingOrder: order,
  };
}

function preset(kind: "title" | "text-image" | "quote"): GraphicContentV1 {
  return createGraphicPreset(kind, {
    labels: {
      title: "Title",
      subtitle: "Subtitle",
      text: "Body",
      quote: "Quote",
      attribution: "Author",
      imageAlt: "Alt",
    },
    createId: (role) => role,
  });
}

describe("GraphicContentV2 contract", () => {
  it("accepts empty compositions and multiple object roles without mutation", () => {
    expect(validateGraphicDocument(document({}))).toEqual(document({}));
    const graphic = document({ title: text("title", "title"), copy: text("copy"), image: image("image") });
    const before = structuredClone(graphic);
    expect(validateGraphicDocument(graphic)).toEqual(graphic);
    expect(graphic).toEqual(before);
  });

  it("reads versioned JSON fixtures without changing their documents", () => {
    const fixture = graphicV2CompositionFixture as GraphicContentV2;
    expect(validateGraphicDocument(graphicV1TitleFixture)).toEqual(graphicV1TitleFixture);
    expect(validateGraphicDocument(fixture)).toEqual(fixture);
    expect(contentDataFromGraphic(fixture)).toMatchObject({
      title: "Fixture title",
      body: "First\nSecond",
      graphic: fixture,
    });
    expect(graphicMediaReferences(fixture)).toEqual([
      { elementId: "image-a", assetId: "media-x" },
      { elementId: "image-b", assetId: "media-x" },
    ]);
    expect(contentGraphicFieldSchema.safeParse({
      ...graphicV2CompositionFixture,
      elementOrder: ["missing"],
    }).success).toBe(false);
  });

  it("enforces 32 elements and eight images independently", () => {
    const elements = Object.fromEntries(
      Array.from({ length: 32 }, (_, index) => [`text-${index}`, text(`text-${index}`)]),
    );
    expect(graphicContentV2Schema.safeParse(document(elements)).success).toBe(true);
    expect(graphicContentV2Schema.safeParse(document({ ...elements, extra: text("extra") })).success).toBe(false);

    const images = Object.fromEntries(
      Array.from({ length: 8 }, (_, index) => [`image-${index}`, image(`image-${index}`)]),
    );
    expect(graphicContentV2Schema.safeParse(document(images)).success).toBe(true);
    expect(graphicContentV2Schema.safeParse(document({ ...images, extra: image("extra") })).success).toBe(false);
  });

  it("requires exact independent paint and reading orders", () => {
    const graphic = document({ a: text("a"), b: text("b") }, ["a", "b"]);
    expect(graphicContentV2Schema.safeParse({ ...graphic, elementOrder: ["a", "a"] }).success).toBe(false);
    expect(graphicContentV2Schema.safeParse({ ...graphic, readingOrder: ["a", "missing"] }).success).toBe(false);
    expect(graphicContentV2Schema.safeParse({ ...graphic, readingOrder: ["a"] }).success).toBe(false);
    expect(graphicContentV2Schema.safeParse({
      ...graphic,
      elements: { ...graphic.elements, a: { ...graphic.elements.a, id: "other" } },
    }).success).toBe(false);
  });

  it("rejects V1 fields, stacking state and temporary media locations", () => {
    const graphic = document({ a: text("a"), image: image("image") });
    const imageElement = graphic.elements.image;
    if (imageElement?.kind !== "image") throw new Error("Missing image fixture");
    expect(graphicContentV2Schema.safeParse({ ...graphic, preset: "title" }).success).toBe(false);
    expect(graphicContentV2Schema.safeParse({ ...graphic, imageSide: "left" }).success).toBe(false);
    expect(graphicContentV2Schema.safeParse({
      ...graphic,
      elements: { ...graphic.elements, a: { ...graphic.elements.a, zIndex: 4 } },
    }).success).toBe(false);
    expect(graphicContentV2Schema.safeParse({
      ...graphic,
      elements: {
        ...graphic.elements,
        image: { ...imageElement, assetId: "https://example.com/private.png" },
      },
    }).success).toBe(false);
  });

  it("keeps geometry readable while enforcing technical bounds and normalized rotation", () => {
    const small = text("small");
    small.rect = { x: -1_000_000, y: 1_000_000, width: 1, height: 1 };
    small.rotation = 359.999;
    expect(graphicContentV2Schema.safeParse(document({ small })).success).toBe(true);
    expect(graphicContentV2Schema.safeParse(document({ small: { ...small, rotation: 360 } })).success).toBe(false);
    expect(graphicContentV2Schema.safeParse(document({ small: { ...small, rotation: -1 } })).success).toBe(false);
    expect(graphicContentV2Schema.safeParse(document({
      small: { ...small, rect: { ...small.rect, width: 100_001 } },
    })).success).toBe(false);
  });

  it("validates an explicit quote link and its two roles", () => {
    const quote = { ...text("quote", "quote"), linkedQuote: { quoteId: "quote", attributionId: "author" } };
    const graphic = document({ quote, author: text("author", "attribution") });
    expect(graphicContentV2Schema.safeParse(graphic).success).toBe(true);
    expect(graphicContentV2Schema.safeParse(document({ quote })).success).toBe(false);
    expect(graphicContentV2Schema.safeParse(document({
      quote,
      author: text("author", "text"),
    })).success).toBe(false);
    expect(graphicContentV2Schema.safeParse(document({
      quote: { ...text("quote", "text"), linkedQuote: { quoteId: "quote", attributionId: "author" } },
      author: text("author", "attribution"),
    })).success).toBe(false);
  });

  it("does not confuse malformed V2 with an opaque future version", () => {
    const malformed = { ...document({ a: text("a") }), elementOrder: ["missing"] };
    expect(contentGraphicFieldSchema.safeParse(malformed).success).toBe(false);
    expect(currentGraphicDocument(malformed)).toBeNull();
    const future = { schemaVersion: 3, opaque: { preserved: true } };
    expect(contentGraphicFieldSchema.safeParse(future).success).toBe(true);
    expect(currentGraphicDocument(future)).toBeNull();
    try {
      validateGraphicDocument(future);
      throw new Error("Expected future version validation to fail");
    } catch (error) {
      expect(error).toMatchObject({ code: "UNSUPPORTED_SCHEMA_VERSION" });
    }
  });
});

describe("GraphicContentV2 conversion and compatibility", () => {
  it.each(["title", "text-image", "quote"] as const)("converts the %s preset without mutation", (kind) => {
    const current = preset(kind);
    const before = structuredClone(current);
    const converted = convertGraphicV1ToV2(current);
    expect(converted.schemaVersion).toBe(2);
    expect(converted.originPreset).toBe(kind);
    expect(converted.elementOrder).toEqual(graphicPaintOrder(current));
    expect(converted.readingOrder).toEqual(current.elementOrder);
    expect(converted.background).toBe(current.background);
    expect(converted.elements).toEqual(Object.fromEntries(
      Object.entries(current.elements).map(([id, element]) => [id, {
        ...element,
        rotation: 0,
        ...(kind === "quote" && element.kind === "text" && element.role === "quote"
          ? { linkedQuote: { quoteId: "quote", attributionId: "attribution" } }
          : {}),
      }]),
    ));
    expect(graphicContentV2Schema.safeParse(converted).success).toBe(true);
    expect(current).toEqual(before);
    expect(deriveContentLegacyFields(converted)).toEqual(deriveContentLegacyFields(current));
    expect(contentDataFromGraphic(converted).graphic).toEqual(converted);
  });

  it("derives title and body in reading order without truncating", () => {
    const graphic = document({
      title: text("title", "title", "Title"),
      first: text("first", "text", "First"),
      second: text("second", "text", "Second"),
    }, ["first", "title", "second"]);
    expect(deriveContentLegacyFields(graphic)).toEqual({ title: "Title", body: "First\nSecond" });
    const long = document({
      first: text("first", "text", "x".repeat(3000)),
      second: text("second", "text", "y".repeat(3000)),
    });
    expect(graphicContentV2Schema.safeParse(long).success).toBe(true);
    expect(() => deriveContentLegacyFields(long)).toThrow(/5000/);
  });

  it("extracts every non-null media reference in paint order", () => {
    const graphic = document({
      first: image("first", "media-x"),
      empty: image("empty"),
      second: image("second", "media-x"),
      third: image("third", "media-y"),
    });
    expect(graphicMediaReferences(graphic)).toEqual([
      { elementId: "first", assetId: "media-x" },
      { elementId: "second", assetId: "media-x" },
      { elementId: "third", assetId: "media-y" },
    ]);
  });
});
