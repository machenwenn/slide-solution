import { z } from "zod";
import { assetIdSchema } from "../presentation/asset-id";

export const GRAPHIC_SURFACE_WIDTH = 1600;
export const GRAPHIC_SURFACE_HEIGHT = 900;
export const GRAPHIC_TITLE_MAX_LENGTH = 200;
export const GRAPHIC_TEXT_MAX_LENGTH = 5000;
export const GRAPHIC_PARAGRAPHS_MAX = 200;
export const GRAPHIC_SEGMENTS_PER_PARAGRAPH_MAX = 500;
export const GRAPHIC_COORDINATE_LIMIT = 1_000_000;
export const GRAPHIC_DIMENSION_LIMIT = 100_000;

const finiteNumber = z.number();
export const graphicElementIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, "Element id must be a stable opaque identifier");

const elementIdSchema = graphicElementIdSchema;

export const graphicRectSchema = z
  .object({
    x: finiteNumber,
    y: finiteNumber,
    width: finiteNumber.positive(),
    height: finiteNumber.positive(),
  })
  .strict();

export const graphicPointSchema = z
  .object({
    x: finiteNumber.min(0).max(1),
    y: finiteNumber.min(0).max(1),
  })
  .strict();

export const graphicTextSegmentSchema = z
  .object({
    text: z.string().max(GRAPHIC_TEXT_MAX_LENGTH),
    bold: z.boolean().default(false),
    italic: z.boolean().default(false),
  })
  .strict();

export const graphicParagraphSchema = z
  .object({
    segments: z.array(graphicTextSegmentSchema).max(GRAPHIC_SEGMENTS_PER_PARAGRAPH_MAX),
  })
  .strict();

const elementBaseSchema = z.object({
  id: elementIdSchema,
  rect: graphicRectSchema,
});

export const graphicTextElementSchema = elementBaseSchema
  .extend({
    kind: z.literal("text"),
    role: z.enum(["title", "subtitle", "text", "quote", "attribution"]),
    paragraphs: z.array(graphicParagraphSchema).max(GRAPHIC_PARAGRAPHS_MAX),
    fontSize: finiteNumber.min(18).max(120),
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Color must be opaque #RRGGBB"),
    align: z.enum(["left", "center", "right"]),
    fontFamily: z.literal("dm-sans"),
    lineHeight: finiteNumber.min(1).max(2),
  })
  .strict();

export const graphicImageElementSchema = elementBaseSchema
  .extend({
    kind: z.literal("image"),
    role: z.literal("image"),
    assetId: assetIdSchema.nullable(),
    alt: z.string().max(500),
    fit: z.enum(["contain", "cover"]),
    focal: graphicPointSchema,
  })
  .strict();

export const graphicElementSchema = z.discriminatedUnion("kind", [
  graphicTextElementSchema,
  graphicImageElementSchema,
]);

export const graphicContentV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    preset: z.enum(["title", "text-image", "quote"]),
    background: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Background must be opaque #RRGGBB"),
    imageSide: z.enum(["left", "right"]).optional(),
    elements: z.record(elementIdSchema, graphicElementSchema),
    elementOrder: z.array(elementIdSchema).max(32),
  })
  .strict()
  .superRefine((graphic, ctx) => {
    if (Object.keys(graphic.elements).length > 32) {
      ctx.addIssue({
        code: "custom",
        path: ["elements"],
        message: "GraphicContentV1 supports at most 32 elements",
      });
    }
    const orderedIds = new Set<string>();
    graphic.elementOrder.forEach((id, index) => {
      if (orderedIds.has(id)) {
        ctx.addIssue({
          code: "custom",
          path: ["elementOrder", index],
          message: `Duplicate element id: ${id}`,
        });
      }
      orderedIds.add(id);
      if (!graphic.elements[id]) {
        ctx.addIssue({
          code: "custom",
          path: ["elementOrder", index],
          message: `Unknown element reference: ${id}`,
        });
      }
    });

    let imageCount = 0;
    for (const [key, element] of Object.entries(graphic.elements)) {
      const path = ["elements", key] as const;
      if (element.id !== key) {
        ctx.addIssue({
          code: "custom",
          path: [...path, "id"],
          message: "Element id must match its record key",
        });
      }
      if (!orderedIds.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: [...path, "id"],
          message: "Element is missing from elementOrder",
        });
      }
      const right = element.rect.x + element.rect.width;
      const bottom = element.rect.y + element.rect.height;
      if (
        Math.abs(element.rect.x) > GRAPHIC_COORDINATE_LIMIT ||
        Math.abs(element.rect.y) > GRAPHIC_COORDINATE_LIMIT ||
        element.rect.width > GRAPHIC_DIMENSION_LIMIT ||
        element.rect.height > GRAPHIC_DIMENSION_LIMIT ||
        !Number.isFinite(right) ||
        !Number.isFinite(bottom)
      ) {
        ctx.addIssue({
          code: "custom",
          path: [...path, "rect"],
          message: "Element exceeds the technical geometry bounds",
        });
      }
      if (element.kind === "image") {
        imageCount += 1;
      } else {
        const textLength = element.paragraphs.reduce(
          (total, paragraph) =>
            total + paragraph.segments.reduce((sum, segment) => sum + segment.text.length, 0),
          0,
        );
        const maximum = element.role === "title" ? GRAPHIC_TITLE_MAX_LENGTH : GRAPHIC_TEXT_MAX_LENGTH;
        if (textLength > maximum) {
          ctx.addIssue({
            code: "custom",
            path: [...path, "paragraphs"],
            message: `Text element exceeds ${maximum} characters`,
          });
        }
      }
    }

    if (imageCount > 1) {
      ctx.addIssue({
        code: "custom",
        path: ["elements"],
        message: "GraphicContentV1 supports at most one image element",
      });
    }
    if (graphic.preset === "text-image" && imageCount !== 1) {
      ctx.addIssue({
        code: "custom",
        path: ["elements"],
        message: "The text-image preset requires one explicit image zone",
      });
    }
    if (graphic.preset === "text-image" && !graphic.imageSide) {
      ctx.addIssue({
        code: "custom",
        path: ["imageSide"],
        message: "The text-image preset requires an image side",
      });
    }
    if (graphic.preset !== "text-image" && graphic.imageSide !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["imageSide"],
        message: "imageSide is only valid for the text-image preset",
      });
    }
  });

export type GraphicRect = z.infer<typeof graphicRectSchema>;
export type GraphicPoint = z.infer<typeof graphicPointSchema>;
export type GraphicTextSegment = z.infer<typeof graphicTextSegmentSchema>;
export type GraphicParagraph = z.infer<typeof graphicParagraphSchema>;
export type GraphicTextElement = z.infer<typeof graphicTextElementSchema>;
export type GraphicImageElement = z.infer<typeof graphicImageElementSchema>;
export type GraphicElement = z.infer<typeof graphicElementSchema>;
export type GraphicContentV1 = z.infer<typeof graphicContentV1Schema>;
export type GraphicPreset = GraphicContentV1["preset"];

export function paragraphsFromText(text: string): GraphicParagraph[] {
  return text.split("\n").map((line) => ({
    segments: line ? [{ text: line, bold: false, italic: false }] : [],
  }));
}

export type GraphicValidationErrorCode = "INVALID_GRAPHIC" | "UNSUPPORTED_SCHEMA_VERSION";

export class GraphicValidationError extends Error {
  readonly code: GraphicValidationErrorCode;
  readonly issues: z.core.$ZodIssue[];

  constructor(code: GraphicValidationErrorCode, message: string, issues: z.core.$ZodIssue[] = []) {
    super(message);
    this.name = "GraphicValidationError";
    this.code = code;
    this.issues = issues;
  }
}

export function validateGraphic(input: unknown): GraphicContentV1 {
  if (
    typeof input === "object" &&
    input !== null &&
    "schemaVersion" in input &&
    input.schemaVersion !== 1
  ) {
    throw new GraphicValidationError(
      "UNSUPPORTED_SCHEMA_VERSION",
      "Unsupported graphic schema version; expected version 1",
    );
  }
  const result = graphicContentV1Schema.safeParse(input);
  if (!result.success) {
    throw new GraphicValidationError(
      "INVALID_GRAPHIC",
      "Invalid GraphicContentV1 document",
      result.error.issues,
    );
  }
  return result.data;
}
