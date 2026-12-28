import { z } from "zod";
import {
  graphicContentV1Schema,
  GRAPHIC_TEXT_MAX_LENGTH,
  GRAPHIC_TITLE_MAX_LENGTH,
  type GraphicContentV1,
  type GraphicPreset,
  type GraphicTextElement,
} from "../content-graphic/schema";
import { createGraphicPreset } from "../content-graphic/presets";
import {
  graphicDocumentSchema,
  validateGraphicDocument,
  type GraphicContentDocument,
} from "../content-graphic/document";
import { graphicContentV2Schema } from "../content-graphic/document-v2";
import {
  GRAPHIC_JSON_DEPTH_MAX,
  GRAPHIC_JSON_NODES_MAX,
} from "../input-limits";
import type { SlideTypeDefinition } from "./types";
import { createContentComposition } from "./content-compositions";

const titleField = z.string().trim().max(GRAPHIC_TITLE_MAX_LENGTH).default("");

export type GraphicJsonValue =
  | string
  | number
  | boolean
  | null
  | GraphicJsonValue[]
  | { [key: string]: GraphicJsonValue };

const graphicJsonValueSchema: z.ZodType<GraphicJsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(graphicJsonValueSchema),
    z.record(z.string(), graphicJsonValueSchema),
  ]),
);

function graphicJsonBoundsError(input: unknown): string | null {
  const stack: Array<{ value: unknown; depth: number }> = [{ value: input, depth: 0 }];
  let nodes = 0;
  while (stack.length > 0) {
    const frame = stack.pop();
    if (!frame) continue;
    nodes += 1;
    if (nodes > GRAPHIC_JSON_NODES_MAX) {
      return `Graphic JSON exceeds ${GRAPHIC_JSON_NODES_MAX} nodes`;
    }
    if (frame.depth > GRAPHIC_JSON_DEPTH_MAX) {
      return `Graphic JSON exceeds depth ${GRAPHIC_JSON_DEPTH_MAX}`;
    }
    if (typeof frame.value === "string") {
      if (Array.from(frame.value).length > GRAPHIC_TEXT_MAX_LENGTH) {
        return `Graphic JSON string exceeds ${GRAPHIC_TEXT_MAX_LENGTH} characters`;
      }
    } else if (Array.isArray(frame.value)) {
      for (const value of frame.value) stack.push({ value, depth: frame.depth + 1 });
    } else if (typeof frame.value === "object" && frame.value !== null) {
      for (const value of Object.values(frame.value as Record<string, unknown>)) {
        stack.push({ value, depth: frame.depth + 1 });
      }
    }
  }
  return null;
}

export const GRAPHIC_FUTURE_SCHEMA_VERSION_MAX = 1000;

export const futureGraphicContentSchema = z
  .unknown()
  .superRefine((input, ctx) => {
    const message = graphicJsonBoundsError(input);
    if (message) {
      ctx.addIssue({ code: "custom", message });
    }
  })
  .pipe(
    z
      .object({
        schemaVersion: z.number().int().min(3).max(GRAPHIC_FUTURE_SCHEMA_VERSION_MAX),
      })
      .catchall(graphicJsonValueSchema),
  );

export const contentGraphicFieldSchema = z.union([
  graphicContentV1Schema,
  graphicContentV2Schema,
  futureGraphicContentSchema,
]);

export const contentSlideDataObject = z.object({
  type: z.literal("content"),
  title: titleField,
  body: z.string().max(GRAPHIC_TEXT_MAX_LENGTH).default(""),
  graphic: contentGraphicFieldSchema.optional(),
});
export type ContentSlideData = z.infer<typeof contentSlideDataObject>;

export type ContentPlayerPayload = null;

export interface ContentAggregate {
  type: "content";
}

export function aggregateContent(): ContentAggregate {
  return { type: "content" };
}

export function currentGraphic(input: unknown): GraphicContentV1 | null {
  const parsed = graphicContentV1Schema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

export function currentGraphicDocument(input: unknown): GraphicContentDocument | null {
  const parsed = graphicDocumentSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

function elementText(element: GraphicTextElement): string {
  return element.paragraphs
    .map((paragraph) => paragraph.segments.map((segment) => segment.text).join(""))
    .join("\n");
}

function roleText(graphic: GraphicContentDocument, role: GraphicTextElement["role"]): string {
  const order = graphic.schemaVersion === 2 ? graphic.readingOrder : graphic.elementOrder;
  const id = order.find((elementId) => {
    const element = graphic.elements[elementId];
    return element?.kind === "text" && element.role === role;
  });
  const element = id ? graphic.elements[id] : undefined;
  return element?.kind === "text" ? elementText(element) : "";
}

export function deriveContentLegacyFields(
  graphic: GraphicContentDocument,
): { title: string; body: string } {
  const current = validateGraphicDocument(graphic);
  let derived: { title: string; body: string };
  if (current.schemaVersion === 1) {
    derived = current.preset === "quote"
      ? { title: roleText(current, "attribution").trim(), body: roleText(current, "quote") }
      : current.preset === "title"
        ? { title: roleText(current, "title").trim(), body: roleText(current, "subtitle") }
        : { title: roleText(current, "title").trim(), body: roleText(current, "text") };
  } else if (current.originPreset === "quote") {
    derived = {
      title: roleText(current, "attribution").trim(),
      body: roleText(current, "quote"),
    };
  } else {
    const titleId = current.readingOrder.find((id) => {
      const element = current.elements[id];
      return element?.kind === "text" && element.role === "title";
    });
    const titleElement = titleId ? current.elements[titleId] : undefined;
    const body = current.readingOrder.flatMap((id) => {
      if (id === titleId) return [];
      const element = current.elements[id];
      return element?.kind === "text" ? [elementText(element)] : [];
    }).join("\n");
    derived = {
      title: titleElement?.kind === "text" ? elementText(titleElement).trim() : "",
      body,
    };
  }
  if (derived.title.length > GRAPHIC_TITLE_MAX_LENGTH) {
    throw new RangeError(`Derived content title exceeds ${GRAPHIC_TITLE_MAX_LENGTH} characters`);
  }
  if (derived.body.length > GRAPHIC_TEXT_MAX_LENGTH) {
    throw new RangeError(`Derived content body exceeds ${GRAPHIC_TEXT_MAX_LENGTH} characters`);
  }
  return derived;
}

export function contentDataFromGraphic(graphic: GraphicContentDocument): ContentSlideData {
  const current = validateGraphicDocument(graphic);
  return {
    type: "content",
    ...deriveContentLegacyFields(current),
    graphic: current,
  };
}

export interface ConvertLegacyContentOptions {
  readonly createId: (role: GraphicTextElement["role"] | "image") => string;
  readonly imageAlt?: string;
}

export function convertLegacyContentToGraphic(
  data: ContentSlideData,
  imageId: string | null,
  preset: GraphicPreset,
  options: ConvertLegacyContentOptions,
): { data: ContentSlideData; imageId: string | null } {
  if (data.graphic !== undefined) throw new RangeError("Only legacy content can be converted");
  if (imageId && preset !== "text-image") {
    throw new RangeError("An existing image requires the text-image preset");
  }
  const labels = preset === "quote"
    ? { quote: data.body, attribution: data.title, imageAlt: options.imageAlt ?? data.title }
    : preset === "title"
      ? { title: data.title, subtitle: data.body, imageAlt: options.imageAlt ?? data.title }
      : { title: data.title, text: data.body, imageAlt: options.imageAlt ?? data.title };
  let graphic = createGraphicPreset(preset, { labels, createId: options.createId });
  if (imageId) {
    const imageElementId = graphic.elementOrder.find((id) => graphic.elements[id]?.kind === "image");
    const image = imageElementId ? graphic.elements[imageElementId] : undefined;
    if (!imageElementId || image?.kind !== "image") throw new RangeError("Missing conversion image zone");
    graphic = graphicContentV1Schema.parse({
      ...graphic,
      elements: {
        ...graphic.elements,
        [imageElementId]: { ...image, assetId: imageId, alt: options.imageAlt ?? data.title },
      },
    });
  }
  return { data: contentDataFromGraphic(graphic), imageId };
}

export function contentLaunchError(
  data: ContentSlideData,
  imageId: string | null,
): "media-mismatch" | "unsupported" | null {
  if (data.graphic === undefined) return null;
  const graphic = currentGraphicDocument(data.graphic);
  if (!graphic) return "unsupported";
  if (graphic.schemaVersion === 2) {
    return imageId === null ? null : "media-mismatch";
  }
  const assetId = graphicAssetId(graphic);
  return assetId === imageId ? null : "media-mismatch";
}

export function graphicAssetId(graphic: GraphicContentV1): string | null {
  const current = graphicContentV1Schema.parse(graphic);
  for (const id of current.elementOrder) {
    const element = current.elements[id];
    if (element?.kind === "image") return element.assetId;
  }
  return null;
}

export function contentMediaConcordanceError(
  data: ContentSlideData,
  imageId: string | null,
): string | null {
  if (data.graphic === undefined) return null;
  const graphic = currentGraphicDocument(data.graphic);
  if (!graphic) return null;
  if (graphic.schemaVersion === 2) {
    return imageId === null
      ? null
      : "GraphicContentV2 requires Slide.imageId to be null while media relations are used";
  }
  const expected = graphicAssetId(graphic);
  return expected === imageId
    ? null
    : `Graphic image assetId ${String(expected)} does not match Slide.imageId ${String(imageId)}`;
}

export const contentDefinition: SlideTypeDefinition<
  ContentSlideData,
  ContentPlayerPayload,
  ContentAggregate
> = {
  type: "content",
  category: "content",
  dataSchema: contentSlideDataObject,
  playerPayloadSchema: null,
  aggregate: () => aggregateContent(),
  defaultData: (options = {}) => contentDataFromGraphic(createContentComposition(
    options.contentLayout ?? "title-content",
    { createId: options.createId },
  )),
  answerPolicy: "none",
  liveResults: false,
  revealOnAdvance: false,
  revealsAnswer: false,
};
