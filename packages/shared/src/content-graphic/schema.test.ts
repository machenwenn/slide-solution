import { describe, expect, it } from "vitest";
import {
  GRAPHIC_COORDINATE_LIMIT,
  GRAPHIC_DIMENSION_LIMIT,
  GRAPHIC_TECHNICAL_ZONE,
  GraphicValidationError,
  extractPlainText,
  getElementConstraints,
  validateGraphic,
  type GraphicContentV1,
  type GraphicImageElement,
  type GraphicTextElement,
} from "./index";

function validGraphic(): GraphicContentV1 {
  return {
    schemaVersion: 1,
    preset: "text-image",
    background: "#FFFFFF",
    imageSide: "right",
    elements: {
      title: {
        id: "title",
        kind: "text",
        role: "title",
        rect: { x: 80, y: 64, width: 1440, height: 128 },
        paragraphs: [
          { segments: [{ text: "Bonjour 世界", bold: true, italic: false }] },
          { segments: [] },
          { segments: [{ text: "Accents : éàç", bold: false, italic: true }] },
        ],
        fontSize: 64,
        color: "#282E3E",
        align: "left",
        fontFamily: "dm-sans",
        lineHeight: 1.2,
      },
      picture: {
        id: "picture",
        kind: "image",
        role: "image",
        rect: { x: 840, y: 232, width: 680, height: 600 },
        assetId: "media-abc123",
        alt: "Image locale",
        fit: "cover",
        focal: { x: 0.5, y: 0.5 },
      },
    },
    elementOrder: ["title", "picture"],
  };
}

function textElement(graphic: GraphicContentV1, id: string): GraphicTextElement {
  const element = graphic.elements[id];
  if (!element || element.kind !== "text") throw new Error(`Expected text element: ${id}`);
  return element;
}

function imageElement(graphic: GraphicContentV1, id: string): GraphicImageElement {
  const element = graphic.elements[id];
  if (!element || element.kind !== "image") throw new Error(`Expected image element: ${id}`);
  return element;
}

function expectInvalid(input: unknown): void {
  try {
    validateGraphic(input);
  } catch (error) {
    expect(error).toBeInstanceOf(GraphicValidationError);
    if (error instanceof GraphicValidationError) expect(error.code).toBe("INVALID_GRAPHIC");
    return;
  }
  throw new Error("Expected graphic validation to fail");
}

describe("GraphicContentV1", () => {
  it("validates a strict document and extracts text without losing paragraphs", () => {
    const graphic = validGraphic();
    const before = structuredClone(graphic);
    expect(validateGraphic(graphic)).toEqual(graphic);
    expect(extractPlainText(graphic)).toBe("Bonjour 世界\n\nAccents : éàç");
    expect(graphic).toEqual(before);
  });

  it("allows negative, off-plan, and larger-than-plan rectangles", () => {
    const graphic = validGraphic();
    textElement(graphic, "title").rect = { x: -120, y: -60, width: 1800, height: 1000 };
    imageElement(graphic, "picture").rect = { x: 1700, y: 950, width: 400, height: 300 };
    expect(validateGraphic(graphic)).toEqual(graphic);
  });

  it("reports future versions explicitly", () => {
    const future = { ...validGraphic(), schemaVersion: 2 };
    try {
      validateGraphic(future);
    } catch (error) {
      expect(error).toMatchObject({
        code: "UNSUPPORTED_SCHEMA_VERSION",
        message: "Unsupported graphic schema version; expected version 1",
      });
      return;
    }
    throw new Error("Expected future version validation to fail");
  });

  it("rejects unknown fields instead of stripping them", () => {
    expectInvalid({ ...validGraphic(), futureField: true });
  });

  it.each([
    ["duplicate order ids", (graphic: GraphicContentV1) => { graphic.elementOrder = ["title", "title"]; }],
    ["missing order references", (graphic: GraphicContentV1) => { graphic.elementOrder = ["title", "missing"]; }],
    ["record and id mismatch", (graphic: GraphicContentV1) => { textElement(graphic, "title").id = "other"; }],
    ["non-finite coordinates", (graphic: GraphicContentV1) => { textElement(graphic, "title").rect.x = Number.NaN; }],
    ["zero dimensions", (graphic: GraphicContentV1) => { textElement(graphic, "title").rect.width = 0; }],
    ["excessive coordinates", (graphic: GraphicContentV1) => { textElement(graphic, "title").rect.x = GRAPHIC_COORDINATE_LIMIT + 1; }],
    ["excessive dimensions", (graphic: GraphicContentV1) => { textElement(graphic, "title").rect.width = GRAPHIC_DIMENSION_LIMIT + 1; }],
    ["URL asset references", (graphic: GraphicContentV1) => { imageElement(graphic, "picture").assetId = "https://example.com/a.png"; }],
    ["non-normalized focal points", (graphic: GraphicContentV1) => { imageElement(graphic, "picture").focal.x = 1.1; }],
  ])("rejects %s", (_label, mutate) => {
    const graphic = validGraphic();
    mutate(graphic);
    expectInvalid(graphic);
  });

  it("enforces current title and body text bounds", () => {
    const title = validGraphic();
    textElement(title, "title").paragraphs = [
      { segments: [{ text: "x".repeat(201), bold: false, italic: false }] },
    ];
    expectInvalid(title);

    const body = validGraphic();
    const bodyElement = textElement(body, "title");
    bodyElement.role = "text";
    bodyElement.paragraphs = [
      { segments: [{ text: "x".repeat(5000), bold: false, italic: false }] },
      { segments: [{ text: "x", bold: false, italic: false }] },
    ];
    expectInvalid(body);
  });

  it("derives technical and group constraints without mutation", () => {
    const graphic = validGraphic();
    const before = structuredClone(graphic);
    const image = getElementConstraints(graphic, "picture");
    const text = getElementConstraints(graphic, "title");
    expect(image.zone).toEqual(GRAPHIC_TECHNICAL_ZONE);
    expect(image.operations.ratioLockable).toBe(true);
    expect(text.zone).toEqual(GRAPHIC_TECHNICAL_ZONE);
    expect(graphic).toEqual(before);

    const quote = validGraphic();
    quote.preset = "quote";
    delete quote.imageSide;
    const quoteText = textElement(quote, "title");
    quoteText.role = "quote";
    quote.elements = { title: quoteText };
    quote.elementOrder = ["title"];
    expect(getElementConstraints(quote, "title")).toMatchObject({
      groupId: "quote-group",
      operations: { move: true, resize: true },
    });
  });
});
