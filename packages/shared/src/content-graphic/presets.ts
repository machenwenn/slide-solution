import { GRAPHIC_COLUMN_LAYOUT } from "./constraints";
import {
  validateGraphic,
  type GraphicContentV1,
  type GraphicParagraph,
  type GraphicPreset,
  type GraphicRect,
  type GraphicTextElement,
} from "./schema";

export interface GraphicPresetLabels {
  readonly title?: string;
  readonly subtitle?: string;
  readonly text?: string;
  readonly quote?: string;
  readonly attribution?: string;
  readonly imageAlt?: string;
}

export interface CreateGraphicPresetOptions {
  readonly labels: GraphicPresetLabels;
  readonly createId: (role: GraphicTextElement["role"] | "image") => string;
  readonly background?: string;
  readonly imageSide?: "left" | "right";
}

export function paragraphsFromText(text: string): GraphicParagraph[] {
  return text.split("\n").map((line) => ({
    segments: line ? [{ text: line, bold: false, italic: false }] : [],
  }));
}

function textElement(
  id: string,
  role: GraphicTextElement["role"],
  rect: GraphicRect,
  text: string,
  fontSize: number,
  align: GraphicTextElement["align"],
): GraphicTextElement {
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
  };
}

export function createGraphicPreset(
  preset: GraphicPreset,
  options: CreateGraphicPresetOptions,
): GraphicContentV1 {
  const usedIds = new Set<string>();
  const id = (role: GraphicTextElement["role"] | "image"): string => {
    const value = options.createId(role);
    if (usedIds.has(value)) throw new RangeError(`Duplicate preset element id: ${value}`);
    usedIds.add(value);
    return value;
  };
  const background = options.background ?? "#FFFFFF";
  let graphic: GraphicContentV1;

  if (preset === "title") {
    const titleId = id("title");
    const subtitleId = id("subtitle");
    graphic = {
      schemaVersion: 1,
      preset,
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
    };
  } else if (preset === "quote") {
    const quoteId = id("quote");
    const attributionId = id("attribution");
    graphic = {
      schemaVersion: 1,
      preset,
      background,
      elements: {
        [quoteId]: textElement(
          quoteId,
          "quote",
          { x: 160, y: 200, width: 1280, height: 360 },
          options.labels.quote ?? "",
          52,
          "center",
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
    };
  } else {
    const titleId = id("title");
    const textId = id("text");
    const imageId = id("image");
    const imageSide = options.imageSide ?? "right";
    const textX = imageSide === "right" ? GRAPHIC_COLUMN_LAYOUT.leftX : GRAPHIC_COLUMN_LAYOUT.rightX;
    const imageX = imageSide === "right" ? GRAPHIC_COLUMN_LAYOUT.rightX : GRAPHIC_COLUMN_LAYOUT.leftX;
    graphic = {
      schemaVersion: 1,
      preset,
      background,
      imageSide,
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
        [imageId]: {
          id: imageId,
          kind: "image",
          role: "image",
          rect: { x: imageX, y: 232, width: 680, height: 600 },
          assetId: null,
          alt: options.labels.imageAlt ?? "",
          fit: "contain",
          focal: { x: 0.5, y: 0.5 },
        },
      },
      elementOrder: [titleId, textId, imageId],
    };
  }

  return validateGraphic(graphic);
}

function oppositeSide(side: "left" | "right"): "left" | "right" {
  return side === "left" ? "right" : "left";
}

function columnX(side: "left" | "right"): number {
  return side === "left" ? GRAPHIC_COLUMN_LAYOUT.leftX : GRAPHIC_COLUMN_LAYOUT.rightX;
}

function moveToColumn(rect: GraphicRect, from: "left" | "right", to: "left" | "right"): GraphicRect {
  return { ...rect, x: columnX(to) + rect.x - columnX(from) };
}

export function invertTextImageColumns(graphic: GraphicContentV1): GraphicContentV1 {
  const current = validateGraphic(graphic);
  if (current.preset !== "text-image" || !current.imageSide) {
    throw new RangeError("Only the text-image preset supports column inversion");
  }
  const elements = Object.values(current.elements);
  const images = elements.filter((element) => element.kind === "image");
  const bodies = elements.filter((element) => element.kind === "text" && element.role === "text");
  if (images.length !== 1 || bodies.length !== 1) {
    throw new RangeError("Column inversion requires one image and one body text element");
  }
  const image = images[0];
  const body = bodies[0];
  if (!image || !body) throw new RangeError("Column inversion elements are missing");
  const nextSide = oppositeSide(current.imageSide);
  const bodySide = oppositeSide(current.imageSide);
  const nextElements = Object.fromEntries(
    Object.entries(current.elements).map(([key, element]) => {
      if (element.id === image.id) {
        return [key, { ...element, rect: moveToColumn(element.rect, current.imageSide as "left" | "right", nextSide) }];
      }
      if (element.id === body.id) {
        return [key, { ...element, rect: moveToColumn(element.rect, bodySide, oppositeSide(bodySide)) }];
      }
      return [key, { ...element, rect: { ...element.rect } }];
    }),
  ) as GraphicContentV1["elements"];
  return validateGraphic({
    ...current,
    imageSide: nextSide,
    elements: nextElements,
    elementOrder: [...current.elementOrder],
  });
}
