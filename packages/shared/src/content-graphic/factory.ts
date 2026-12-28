import { GRAPHIC_COLUMN_LAYOUT } from "./constraints";
import {
  graphicContentV2Schema,
  type GraphicContentV2,
  type GraphicContentV2ImageElement,
  type GraphicContentV2TextElement,
} from "./document-v2";
import {
  paragraphsFromText,
  type GraphicPreset,
  type GraphicRect,
  type GraphicTextElement,
} from "./schema";

export interface GraphicV2Labels {
  readonly title?: string;
  readonly subtitle?: string;
  readonly text?: string;
  readonly quote?: string;
  readonly attribution?: string;
  readonly imageAlt?: string;
}

export interface CreateGraphicV2Options {
  readonly labels: GraphicV2Labels;
  readonly createId: (role: GraphicTextElement["role"] | "image") => string;
  readonly background?: string;
  readonly imageSide?: "left" | "right";
}

function textElement(
  id: string,
  role: GraphicTextElement["role"],
  rect: GraphicRect,
  text: string,
  fontSize: number,
  align: GraphicTextElement["align"],
  linkedQuote?: GraphicContentV2TextElement["linkedQuote"],
): GraphicContentV2TextElement {
  return {
    id,
    kind: "text",
    role,
    rect,
    paragraphs: paragraphsFromText(text),
    fontSize,
    color: "#282E3E",
    align,
    fontFamily: "dm-sans",
    lineHeight: 1.2,
    rotation: 0,
    ...(linkedQuote ? { linkedQuote } : {}),
  };
}

function imageElement(
  id: string,
  rect: GraphicRect,
  alt: string,
): GraphicContentV2ImageElement {
  return {
    id,
    kind: "image",
    role: "image",
    rect,
    assetId: null,
    alt,
    fit: "contain",
    focal: { x: 0.5, y: 0.5 },
    rotation: 0,
  };
}

export function createGraphicV2(
  preset: GraphicPreset,
  options: CreateGraphicV2Options,
): GraphicContentV2 {
  const usedIds = new Set<string>();
  const id = (role: GraphicTextElement["role"] | "image"): string => {
    const value = options.createId(role);
    if (usedIds.has(value)) throw new RangeError(`Duplicate preset element id: ${value}`);
    usedIds.add(value);
    return value;
  };
  const background = options.background ?? "#FFFFFF";

  if (preset === "title") {
    const titleId = id("title");
    const subtitleId = id("subtitle");
    return graphicContentV2Schema.parse({
      schemaVersion: 2,
      background,
      elements: {
        [titleId]: textElement(
          titleId,
          "title",
          { x: 120, y: 240, width: 1360, height: 210 },
          options.labels.title ?? "",
          72,
          "center",
        ),
        [subtitleId]: textElement(
          subtitleId,
          "subtitle",
          { x: 160, y: 490, width: 1280, height: 140 },
          options.labels.subtitle ?? "",
          36,
          "center",
        ),
      },
      elementOrder: [titleId, subtitleId],
      readingOrder: [titleId, subtitleId],
      originPreset: "title",
    });
  }

  if (preset === "quote") {
    const quoteId = id("quote");
    const attributionId = id("attribution");
    return graphicContentV2Schema.parse({
      schemaVersion: 2,
      background,
      elements: {
        [quoteId]: textElement(
          quoteId,
          "quote",
          { x: 160, y: 200, width: 1280, height: 360 },
          options.labels.quote ?? "",
          52,
          "center",
          { quoteId, attributionId },
        ),
        [attributionId]: textElement(
          attributionId,
          "attribution",
          { x: 160, y: 600, width: 1280, height: 100 },
          options.labels.attribution ?? "",
          28,
          "right",
        ),
      },
      elementOrder: [quoteId, attributionId],
      readingOrder: [quoteId, attributionId],
      originPreset: "quote",
    });
  }

  const titleId = id("title");
  const textId = id("text");
  const imageId = id("image");
  const imageSide = options.imageSide ?? "right";
  const textX = imageSide === "right" ? GRAPHIC_COLUMN_LAYOUT.leftX : GRAPHIC_COLUMN_LAYOUT.rightX;
  const imageX = imageSide === "right" ? GRAPHIC_COLUMN_LAYOUT.rightX : GRAPHIC_COLUMN_LAYOUT.leftX;
  return graphicContentV2Schema.parse({
    schemaVersion: 2,
    background,
    elements: {
      [titleId]: textElement(
        titleId,
        "title",
        { x: 80, y: 64, width: 1440, height: 128 },
        options.labels.title ?? "",
        56,
        "left",
      ),
      [textId]: textElement(
        textId,
        "text",
        { x: textX, y: 232, width: 680, height: 600 },
        options.labels.text ?? "",
        32,
        "left",
      ),
      [imageId]: imageElement(
        imageId,
        { x: imageX, y: 232, width: 680, height: 600 },
        options.labels.imageAlt ?? "",
      ),
    },
    elementOrder: [imageId, titleId, textId],
    readingOrder: [titleId, textId, imageId],
    originPreset: "text-image",
  });
}
