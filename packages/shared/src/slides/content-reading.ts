import { assetIdSchema } from "../asset-id";
import { convertGraphicV1ToV2 } from "../content-graphic/conversion";
import { graphicDocumentSchema } from "../content-graphic/document";
import {
  graphicContentV2Schema,
  type GraphicContentV2,
  type GraphicContentV2TextElement,
} from "../content-graphic/document-v2";
import { paragraphsFromText } from "../content-graphic/presets";
import type { GraphicRect } from "../content-graphic/schema";
import {
  contentDataFromGraphic,
  contentSlideDataObject,
  deriveContentLegacyFields,
  futureGraphicContentSchema,
  graphicAssetId,
  type ContentSlideData,
} from "./content";

export type ContentReadingSource = "classic" | "v1" | "v2" | "future" | "unknown";
export type ContentReadingBlockReason = "invalid" | "unsupported" | "media-mismatch";
export type ContentReadingReviewReason =
  | "surface-layout"
  | "image-layout"
  | "conversion-failed"
  | "derived-fields";

export interface ContentReadCandidate {
  readonly data: ContentSlideData;
  readonly graphic: GraphicContentV2;
  readonly imageId: null;
}

export type ContentSlideReading =
  | {
      readonly status: "ready";
      readonly source: "v1" | "v2";
      readonly normalized: boolean;
      readonly data: ContentSlideData;
      readonly graphic: GraphicContentV2;
      readonly imageId: null;
    }
  | {
      readonly status: "review";
      readonly source: "classic" | "v1";
      readonly reason: ContentReadingReviewReason;
      readonly data: ContentSlideData;
      readonly imageId: string | null;
      readonly candidate: ContentReadCandidate | null;
    }
  | {
      readonly status: "blocked";
      readonly source: ContentReadingSource;
      readonly reason: ContentReadingBlockReason;
      readonly data: ContentSlideData;
      readonly imageId: string | null;
    };

export interface ReadContentSlideInput {
  readonly slideId: string;
  readonly data: ContentSlideData;
  readonly imageId?: string | null;
  readonly createId?: (role: "title" | "text") => string;
}

function sourceOf(graphic: unknown): ContentReadingSource {
  if (typeof graphic !== "object" || graphic === null || !("schemaVersion" in graphic)) {
    return graphic === undefined ? "classic" : "unknown";
  }
  if (graphic.schemaVersion === 1) return "v1";
  if (graphic.schemaVersion === 2) return "v2";
  if (typeof graphic.schemaVersion === "number" && graphic.schemaVersion >= 3) return "future";
  return "unknown";
}

function blocked(
  data: ContentSlideData,
  imageId: string | null,
  source: ContentReadingSource,
  reason: ContentReadingBlockReason,
): ContentSlideReading {
  return { status: "blocked", source, reason, data, imageId };
}

function stableHash(value: string): string {
  const states = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  const primes = [0x01000193, 0x01000193, 0x01000193, 0x01000193];
  for (const byte of new TextEncoder().encode(value)) {
    for (let index = 0; index < states.length; index += 1) {
      const state = states[index] ?? 0;
      states[index] = Math.imul(state ^ byte, primes[index] ?? 0x01000193) ^ (state >>> 13);
    }
  }
  return states.map((state, index) => {
    let mixed = state ^ (state >>> (16 + index));
    mixed = Math.imul(mixed ^ (mixed >>> 15), 0x2c1b3c6d);
    mixed = Math.imul(mixed ^ (mixed >>> 12), 0x297a2d39);
    return ((mixed ^ (mixed >>> 15)) >>> 0).toString(16).padStart(8, "0");
  }).join("");
}

export function stableClassicElementId(
  slideId: string,
  role: "title" | "text",
): string {
  return `legacy-${role}-${stableHash(slideId)}`;
}

function classicTextElement(
  id: string,
  role: "title" | "text",
  rect: GraphicRect,
  text: string,
  fontSize: number,
): GraphicContentV2TextElement {
  return {
    id,
    kind: "text",
    role,
    rect,
    paragraphs: paragraphsFromText(text),
    fontSize,
    color: "#282E3E",
    align: "center",
    fontFamily: "dm-sans",
    lineHeight: 1.2,
    rotation: 0,
  };
}

function createClassicCandidate(
  data: ContentSlideData,
  createId: (role: "title" | "text") => string,
): ContentReadCandidate {
  const titleId = createId("title");
  const textId = createId("text");
  const graphic = graphicContentV2Schema.parse({
    schemaVersion: 2,
    background: "#FFFFFF",
    elements: {
      [titleId]: classicTextElement(
        titleId,
        "title",
        { x: 80, y: 220, width: 1440, height: 180 },
        data.title,
        60,
      ),
      [textId]: classicTextElement(
        textId,
        "text",
        { x: 80, y: 440, width: 1440, height: 280 },
        data.body,
        30,
      ),
    },
    elementOrder: [titleId, textId],
    readingOrder: [titleId, textId],
  });
  return { data: contentDataFromGraphic(graphic), graphic, imageId: null };
}

function matchesDerivedFields(
  data: ContentSlideData,
  graphic: Parameters<typeof deriveContentLegacyFields>[0],
): boolean {
  try {
    const derived = deriveContentLegacyFields(graphic);
    return data.title === derived.title && data.body === derived.body;
  } catch {
    return false;
  }
}

export function readContentSlide(input: ReadContentSlideInput): ContentSlideReading {
  const source = sourceOf(input.data?.graphic);
  const imageId = input.imageId ?? null;
  if (input.imageId !== undefined && !assetIdSchema.nullable().safeParse(input.imageId).success) {
    return blocked(input.data, imageId, source, "invalid");
  }
  const parsed = contentSlideDataObject.safeParse(input.data);
  if (!parsed.success) return blocked(input.data, imageId, source, "invalid");
  const data = parsed.data;

  if (data.graphic === undefined) {
    if (imageId !== null) {
      return {
        status: "review",
        source: "classic",
        reason: "image-layout",
        data,
        imageId,
        candidate: null,
      };
    }
    try {
      const candidate = createClassicCandidate(
        data,
        input.createId ?? ((role) => stableClassicElementId(input.slideId, role)),
      );
      return {
        status: "review",
        source: "classic",
        reason: "surface-layout",
        data,
        imageId: null,
        candidate,
      };
    } catch {
      return {
        status: "review",
        source: "classic",
        reason: "conversion-failed",
        data,
        imageId: null,
        candidate: null,
      };
    }
  }

  if (data.graphic.schemaVersion !== 1 && data.graphic.schemaVersion !== 2) {
    const future = futureGraphicContentSchema.safeParse(data.graphic).success;
    return blocked(data, imageId, future ? "future" : source, future ? "unsupported" : "invalid");
  }
  const current = graphicDocumentSchema.safeParse(data.graphic);
  if (!current.success) return blocked(data, imageId, source, "invalid");
  const graphic = current.data;
  if (!matchesDerivedFields(data, graphic)) return blocked(data, imageId, source, "invalid");

  if (input.imageId !== undefined) {
    if (graphic.schemaVersion === 2 && imageId !== null) {
      return blocked(data, imageId, "v2", "media-mismatch");
    }
    if (graphic.schemaVersion === 1 && graphicAssetId(graphic) !== imageId) {
      return blocked(data, imageId, "v1", "media-mismatch");
    }
  }

  if (graphic.schemaVersion === 2) {
    const preserveSource = input.data.title === data.title && input.data.body === data.body;
    return {
      status: "ready",
      source: "v2",
      normalized: false,
      data: preserveSource ? input.data : data,
      graphic: preserveSource ? input.data.graphic as GraphicContentV2 : graphic,
      imageId: null,
    };
  }

  try {
    const normalized = convertGraphicV1ToV2(graphic);
    const normalizedData = contentDataFromGraphic(normalized);
    if (normalizedData.title !== data.title || normalizedData.body !== data.body) {
      return {
        status: "review",
        source: "v1",
        reason: "derived-fields",
        data,
        imageId,
        candidate: { data: normalizedData, graphic: normalized, imageId: null },
      };
    }
    return {
      status: "ready",
      source: "v1",
      normalized: true,
      data: normalizedData,
      graphic: normalized,
      imageId: null,
    };
  } catch {
    return blocked(data, imageId, "v1", "invalid");
  }
}
