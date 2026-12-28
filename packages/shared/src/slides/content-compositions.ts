import { GRAPHIC_COLUMN_LAYOUT } from "../content-graphic/constraints";
import {
  graphicContentV2Schema,
  type GraphicContentV2,
  type GraphicContentV2ImageElement,
  type GraphicContentV2TextElement,
} from "../content-graphic/document-v2";
import { paragraphsFromText } from "../content-graphic/presets";
import type { GraphicRect, GraphicTextElement } from "../content-graphic/schema";

export const CONTENT_COMPOSITION_LAYOUTS = [
  "title-content",
  "title-subtitle",
  "blank",
  "text-image",
  "quote",
] as const;

export type ContentCompositionLayout = (typeof CONTENT_COMPOSITION_LAYOUTS)[number];
export type ContentCompositionElementRole = GraphicTextElement["role"] | "image";

export interface CreateContentCompositionOptions {
  readonly createId?: (role: ContentCompositionElementRole) => string;
}

function textElement(
  id: string,
  role: GraphicTextElement["role"],
  rect: GraphicRect,
  fontSize: number,
  align: GraphicTextElement["align"],
  linkedQuote?: GraphicContentV2TextElement["linkedQuote"],
): GraphicContentV2TextElement {
  return {
    id,
    kind: "text",
    role,
    rect,
    paragraphs: paragraphsFromText(""),
    fontSize,
    color: "#282E3E",
    align,
    fontFamily: "dm-sans",
    lineHeight: 1.2,
    rotation: 0,
    ...(linkedQuote ? { linkedQuote } : {}),
  };
}

function imageElement(id: string, rect: GraphicRect): GraphicContentV2ImageElement {
  return {
    id,
    kind: "image",
    role: "image",
    rect,
    assetId: null,
    alt: "",
    fit: "contain",
    focal: { x: 0.5, y: 0.5 },
    rotation: 0,
  };
}

export function createContentComposition(
  layout: ContentCompositionLayout = "title-content",
  options: CreateContentCompositionOptions = {},
): GraphicContentV2 {
  const createId = options.createId ?? ((role: ContentCompositionElementRole) =>
    `${role}-${globalThis.crypto.randomUUID()}`);
  const usedIds = new Set<string>();
  const id = (role: ContentCompositionElementRole): string => {
    const value = createId(role);
    if (usedIds.has(value)) throw new RangeError(`Duplicate composition element id: ${value}`);
    usedIds.add(value);
    return value;
  };

  if (layout === "blank") {
    return graphicContentV2Schema.parse({
      schemaVersion: 2,
      background: "#FFFFFF",
      elements: {},
      elementOrder: [],
      readingOrder: [],
    });
  }

  if (layout === "title-content") {
    const titleId = id("title");
    const textId = id("text");
    return graphicContentV2Schema.parse({
      schemaVersion: 2,
      background: "#FFFFFF",
      elements: {
        [titleId]: textElement(titleId, "title", { x: 100, y: 70, width: 1400, height: 130 }, 64, "left"),
        [textId]: textElement(textId, "text", { x: 100, y: 230, width: 1400, height: 590 }, 36, "left"),
      },
      elementOrder: [titleId, textId],
      readingOrder: [titleId, textId],
    });
  }

  if (layout === "title-subtitle") {
    const titleId = id("title");
    const subtitleId = id("subtitle");
    return graphicContentV2Schema.parse({
      schemaVersion: 2,
      background: "#FFFFFF",
      elements: {
        [titleId]: textElement(titleId, "title", { x: 150, y: 260, width: 1300, height: 180 }, 76, "center"),
        [subtitleId]: textElement(subtitleId, "subtitle", { x: 200, y: 470, width: 1200, height: 120 }, 40, "center"),
      },
      elementOrder: [titleId, subtitleId],
      readingOrder: [titleId, subtitleId],
      originPreset: "title",
    });
  }

  if (layout === "quote") {
    const quoteId = id("quote");
    const attributionId = id("attribution");
    return graphicContentV2Schema.parse({
      schemaVersion: 2,
      background: "#FFFFFF",
      elements: {
        [quoteId]: textElement(
          quoteId,
          "quote",
          { x: 160, y: 200, width: 1280, height: 360 },
          52,
          "center",
          { quoteId, attributionId },
        ),
        [attributionId]: textElement(
          attributionId,
          "attribution",
          { x: 160, y: 600, width: 1280, height: 100 },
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
  return graphicContentV2Schema.parse({
    schemaVersion: 2,
    background: "#FFFFFF",
    elements: {
      [titleId]: textElement(titleId, "title", { x: 80, y: 64, width: 1440, height: 128 }, 56, "left"),
      [textId]: textElement(textId, "text", {
        x: GRAPHIC_COLUMN_LAYOUT.leftX,
        y: GRAPHIC_COLUMN_LAYOUT.y,
        width: GRAPHIC_COLUMN_LAYOUT.width,
        height: GRAPHIC_COLUMN_LAYOUT.height,
      }, 32, "left"),
      [imageId]: imageElement(imageId, {
        x: GRAPHIC_COLUMN_LAYOUT.rightX,
        y: GRAPHIC_COLUMN_LAYOUT.y,
        width: GRAPHIC_COLUMN_LAYOUT.width,
        height: GRAPHIC_COLUMN_LAYOUT.height,
      }),
    },
    elementOrder: [imageId, titleId, textId],
    readingOrder: [titleId, textId, imageId],
    originPreset: "text-image",
  });
}
