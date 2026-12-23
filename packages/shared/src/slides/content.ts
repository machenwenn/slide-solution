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
import type { SlideTypeDefinition } from "./types";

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
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(graphicJsonValueSchema),
    z.record(graphicJsonValueSchema),
  ]),
);

export const futureGraphicContentSchema = z
  .object({ schemaVersion: z.number().int().min(2) })
  .catchall(graphicJsonValueSchema);

export const contentGraphicFieldSchema = z.union([
  graphicContentV1Schema,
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

function elementText(element: GraphicTextElement): string {
  return element.paragraphs
    .map((paragraph) => paragraph.segments.map((segment) => segment.text).join(""))
    .join("\n");
}

function roleText(graphic: GraphicContentV1, role: GraphicTextElement["role"]): string {
  const id = graphic.elementOrder.find((elementId) => {
    const element = graphic.elements[elementId];
    return element?.kind === "text" && element.role === role;
  });
  const element = id ? graphic.elements[id] : undefined;
  return element?.kind === "text" ? elementText(element) : "";
}

export function deriveContentLegacyFields(graphic: GraphicContentV1): { title: string; body: string } {
  const current = graphicContentV1Schema.parse(graphic);
  const derived = current.preset === "quote"
    ? { title: roleText(current, "attribution").trim(), body: roleText(current, "quote") }
    : current.preset === "title"
      ? { title: roleText(current, "title").trim(), body: roleText(current, "subtitle") }
      : { title: roleText(current, "title").trim(), body: roleText(current, "text") };
  if (derived.title.length > GRAPHIC_TITLE_MAX_LENGTH) {
    throw new RangeError(`Derived content title exceeds ${GRAPHIC_TITLE_MAX_LENGTH} characters`);
  }
  if (derived.body.length > GRAPHIC_TEXT_MAX_LENGTH) {
    throw new RangeError(`Derived content body exceeds ${GRAPHIC_TEXT_MAX_LENGTH} characters`);
  }
  return derived;
}

export function contentDataFromGraphic(graphic: GraphicContentV1): ContentSlideData {
  const current = graphicContentV1Schema.parse(graphic);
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
): "image-required" | "media-mismatch" | null {
  const graphic = currentGraphic(data.graphic);
  if (!graphic) return null;
  const assetId = graphicAssetId(graphic);
  if (graphic.preset === "text-image" && !assetId) return "image-required";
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
  const graphic = currentGraphic(data.graphic);
  if (!graphic) return null;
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
  defaultData: () => ({ type: "content", title: "", body: "" }),
  answerPolicy: "none",
  liveResults: false,
  revealOnAdvance: false,
  revealsAnswer: false,
};
