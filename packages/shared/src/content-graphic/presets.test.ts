import { describe, expect, it } from "vitest";
import {
  GraphicValidationError,
  createGraphicPreset,
  extractPlainText,
  invertTextImageColumns,
  validateGraphic,
  type GraphicContentV1,
  type GraphicImageElement,
  type GraphicTextElement,
} from "./index";

const labels = {
  title: "Présentation 世界",
  subtitle: "Sous-titre accentué",
  text: "Première ligne\n\nTroisième ligne 中文",
  quote: "Une citation avec des accents : éàç",
  attribution: "Autrice 或作者",
  imageAlt: "Photographie locale",
};

function ids() {
  let index = 0;
  return (role: string) => `${role}-${++index}`;
}

function textElement(graphic: GraphicContentV1, role: GraphicTextElement["role"]): GraphicTextElement {
  const element = Object.values(graphic.elements).find(
    (candidate) => candidate.kind === "text" && candidate.role === role,
  );
  if (!element || element.kind !== "text") throw new Error(`Missing text role: ${role}`);
  return element;
}

function imageElement(graphic: GraphicContentV1): GraphicImageElement {
  const element = Object.values(graphic.elements).find((candidate) => candidate.kind === "image");
  if (!element || element.kind !== "image") throw new Error("Missing image");
  return element;
}

describe("graphic presets", () => {
  it("creates the title model at the recipe coordinates", () => {
    const graphic = createGraphicPreset("title", { labels, createId: ids() });
    expect(textElement(graphic, "title").rect).toEqual({ x: 120, y: 240, width: 1360, height: 210 });
    expect(textElement(graphic, "subtitle").rect).toEqual({ x: 160, y: 490, width: 1280, height: 140 });
    expect(extractPlainText(graphic)).toBe("Présentation 世界\nSous-titre accentué");
    expect(validateGraphic(graphic)).toEqual(graphic);
  });

  it("creates text-image with localized text and an explicit empty image zone", () => {
    const graphic = createGraphicPreset("text-image", { labels, createId: ids() });
    expect(graphic.imageSide).toBe("right");
    expect(textElement(graphic, "title").rect).toEqual({ x: 80, y: 64, width: 1440, height: 128 });
    expect(textElement(graphic, "text").rect).toEqual({ x: 80, y: 232, width: 680, height: 600 });
    expect(imageElement(graphic).rect).toEqual({ x: 840, y: 232, width: 680, height: 600 });
    expect(imageElement(graphic).assetId).toBeNull();
    expect(imageElement(graphic).alt).toBe(labels.imageAlt);
    expect(textElement(graphic, "text").paragraphs).toHaveLength(3);
    expect(textElement(graphic, "text").paragraphs[1]?.segments).toEqual([]);
  });

  it("creates the quote model with independent text blocks", () => {
    const graphic = createGraphicPreset("quote", { labels, createId: ids() });
    expect(textElement(graphic, "quote").rect).toEqual({ x: 160, y: 200, width: 1280, height: 360 });
    expect(textElement(graphic, "attribution").rect).toEqual({ x: 160, y: 600, width: 1280, height: 100 });
    expect(extractPlainText(graphic)).toBe(`${labels.quote}\n${labels.attribution}`);
  });

  it("rejects duplicate or invalid caller-provided ids", () => {
    expect(() => createGraphicPreset("title", { labels, createId: () => "same" })).toThrow(RangeError);
    expect(() =>
      createGraphicPreset("title", { labels, createId: (role) => `not valid ${role}` }),
    ).toThrowError(GraphicValidationError);
  });
});

describe("text-image column inversion", () => {
  it("preserves ids, order, dimensions, and relative column offsets without mutation", () => {
    const graphic = createGraphicPreset("text-image", { labels, createId: ids(), imageSide: "left" });
    const image = imageElement(graphic);
    image.rect = { ...image.rect, x: 64 };
    const before = structuredClone(graphic);
    const inverted = invertTextImageColumns(graphic);
    expect(graphic).toEqual(before);
    expect(inverted.imageSide).toBe("right");
    expect(inverted.elementOrder).toEqual(graphic.elementOrder);
    expect(Object.keys(inverted.elements)).toEqual(Object.keys(graphic.elements));
    expect(imageElement(inverted).rect).toEqual({ ...image.rect, x: 824 });
    expect(textElement(inverted, "text").rect).toEqual({
      ...textElement(graphic, "text").rect,
      x: 80,
    });
    expect(invertTextImageColumns(inverted)).toEqual(graphic);
  });

  it("refuses inversion for other presets", () => {
    const graphic = createGraphicPreset("quote", { labels, createId: ids() });
    expect(() => invertTextImageColumns(graphic)).toThrow(RangeError);
  });
});
