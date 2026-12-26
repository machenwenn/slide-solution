import { describe, expect, it } from "vitest";
import { contentGraphic } from "@slide-solution/shared";

type GraphicTextElement = contentGraphic.GraphicTextElement;
import {
  graphicElementText,
  moveGraphicElementTo,
  patchGraphicRects,
  patchGraphicTextElement,
  replaceGraphicElementText,
  styleGraphicElementRange,
} from "./graphic-editing";

function preset(kind: "title" | "text-image" | "quote") {
  return contentGraphic.createGraphicPreset(kind, {
    labels: {
      title: "Title",
      subtitle: "Subtitle",
      text: "Body",
      quote: "Quote",
      attribution: "Author",
    },
    createId: (role) => role,
  });
}

describe("graphic editing transformations", () => {
  it("preserves structured styles outside the edited range, including emoji and newlines", () => {
    const graphic = preset("title");
    const title = graphic.elements.title;
    if (title?.kind !== "text") throw new Error("Missing title");
    const styled: GraphicTextElement = {
      ...title,
      paragraphs: [{
        segments: [
          { text: "Hello ", bold: true, italic: false },
          { text: "world", bold: false, italic: true },
        ],
      }],
    };
    const next = replaceGraphicElementText(styled, "Hello brave world");
    expect(graphicElementText(next)).toBe("Hello brave world");
    expect(next.paragraphs[0]?.segments).toEqual([
      { text: "Hello brave ", bold: true, italic: false },
      { text: "world", bold: false, italic: true },
    ]);
    const multilingual = replaceGraphicElementText(next, "Hello brave world\n和 😀");
    expect(graphicElementText(multilingual)).toBe("Hello brave world\n和 😀");
    expect(multilingual.paragraphs).toHaveLength(2);
    expect(styled.paragraphs[0]?.segments).toHaveLength(2);
  });

  it("styles only the selected structured text range", () => {
    const graphic = preset("title");
    const title = graphic.elements.title;
    if (title?.kind !== "text") throw new Error("Missing title");
    const element: GraphicTextElement = {
      ...title,
      paragraphs: [{ segments: [{ text: "Hello world", bold: false, italic: false }] }],
    };
    const next = styleGraphicElementRange(element, 0, 5, { bold: true });
    expect(next.paragraphs[0]?.segments).toEqual([
      { text: "Hello", bold: true, italic: false },
      { text: " world", bold: false, italic: false },
    ]);
    expect(graphicElementText(next)).toBe("Hello world");
  });

  it("applies font, color, alignment, bold and italic to structured segments", () => {
    const next = patchGraphicTextElement(preset("text-image"), "title", {
      fontSize: 64,
      color: "#112233",
      align: "right",
      bold: true,
      italic: true,
    });
    expect(next.elements.title).toMatchObject({
      fontSize: 64,
      color: "#112233",
      align: "right",
      paragraphs: [{ segments: [{ text: "Title", bold: true, italic: true }] }],
    });
    expect(() => contentGraphic.validateGraphic(next)).not.toThrow();
  });

  it("patches rectangles without changing stable element identities", () => {
    const graphic = preset("text-image");
    const next = patchGraphicRects(graphic, {
      title: { x: 100, y: 80, width: 1200, height: 140 },
    });
    expect(next.elements.title?.rect).toEqual({ x: 100, y: 80, width: 1200, height: 140 });
    expect(next.elements.title?.id).toBe("title");
    expect(next.elements.image).toEqual(graphic.elements.image);
  });

  it("moves quote and attribution together for numeric and gesture edits", () => {
    const graphic = preset("quote");
    const quote = graphic.elements.quote;
    const attribution = graphic.elements.attribution;
    if (!quote || !attribution) throw new Error("Missing quote elements");
    const next = moveGraphicElementTo(graphic, "quote", {
      ...quote.rect,
      x: quote.rect.x + 25,
      y: quote.rect.y + 15,
    });
    expect(next.elements.quote?.rect).toMatchObject({ x: quote.rect.x + 25, y: quote.rect.y + 15 });
    expect(next.elements.attribution?.rect).toMatchObject({
      x: attribution.rect.x + 25,
      y: attribution.rect.y + 15,
    });
    expect(next.elements.quote?.rect.width).toBe(quote.rect.width);
    expect(next.elements.attribution?.rect.width).toBe(attribution.rect.width);
  });

  it("inverts text and image columns as one validated document transformation", () => {
    const graphic = preset("text-image");
    const next = contentGraphic.invertTextImageColumns(graphic);
    expect(next.imageSide).toBe("left");
    expect(next.elements.image?.rect.x).toBe(contentGraphic.GRAPHIC_COLUMN_LAYOUT.leftX);
    expect(next.elements.text?.rect.x).toBe(contentGraphic.GRAPHIC_COLUMN_LAYOUT.rightX);
    expect(next.elementOrder).toEqual(graphic.elementOrder);
  });

  it("preserves version 2 rotation and independent orders during structured edits", () => {
    const graphic = contentGraphic.convertGraphicV1ToV2(preset("text-image"));
    const title = graphic.elements.title;
    if (title?.kind !== "text") throw new Error("Missing title");
    const rotated = {
      ...graphic,
      elements: { ...graphic.elements, title: { ...title, rotation: 45 } },
    };
    const next = patchGraphicRects(
      patchGraphicTextElement(rotated, "title", { text: "Updated" }),
      { title: { x: 140, y: 80, width: 1200, height: 140 } },
    );
    expect(next.elements.title).toMatchObject({
      rotation: 45,
      rect: { x: 140, y: 80, width: 1200, height: 140 },
    });
    expect(next.elementOrder).toEqual(rotated.elementOrder);
    expect(next.readingOrder).toEqual(rotated.readingOrder);
    expect(() => contentGraphic.validateGraphicDocument(next)).not.toThrow();
  });
});
