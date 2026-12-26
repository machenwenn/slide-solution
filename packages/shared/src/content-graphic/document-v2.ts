import { z } from "zod";
import {
  GRAPHIC_COORDINATE_LIMIT,
  GRAPHIC_DIMENSION_LIMIT,
  GRAPHIC_TEXT_MAX_LENGTH,
  GRAPHIC_TITLE_MAX_LENGTH,
  graphicElementIdSchema,
  graphicImageElementSchema,
  graphicTextElementSchema,
} from "./schema";

export const GRAPHIC_ELEMENTS_MAX = 32;
export const GRAPHIC_IMAGES_MAX = 8;

export const graphicRotationSchema = z
  .number()
  .refine((value) => value >= 0 && value < 360, "Rotation must be normalized to [0, 360)");

export const graphicLinkedQuoteSchema = z
  .object({
    quoteId: graphicElementIdSchema,
    attributionId: graphicElementIdSchema,
  })
  .strict();

export const graphicContentV2TextElementSchema = graphicTextElementSchema.extend({
  rotation: graphicRotationSchema,
  linkedQuote: graphicLinkedQuoteSchema.optional(),
});

export const graphicContentV2ImageElementSchema = graphicImageElementSchema.extend({
  rotation: graphicRotationSchema,
});

export const graphicContentV2ElementSchema = z.discriminatedUnion("kind", [
  graphicContentV2TextElementSchema,
  graphicContentV2ImageElementSchema,
]);

export const graphicContentV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    background: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Background must be opaque #RRGGBB"),
    elements: z.record(graphicElementIdSchema, graphicContentV2ElementSchema),
    elementOrder: z.array(graphicElementIdSchema).max(GRAPHIC_ELEMENTS_MAX),
    readingOrder: z.array(graphicElementIdSchema).max(GRAPHIC_ELEMENTS_MAX),
    originPreset: z.enum(["title", "text-image", "quote"]).optional(),
  })
  .strict()
  .superRefine((graphic, ctx) => {
    const keys = Object.keys(graphic.elements);
    if (keys.length > GRAPHIC_ELEMENTS_MAX) {
      ctx.addIssue({
        code: "custom",
        path: ["elements"],
        message: `GraphicContentV2 supports at most ${GRAPHIC_ELEMENTS_MAX} elements`,
      });
    }

    const checkOrder = (order: readonly string[], path: "elementOrder" | "readingOrder") => {
      const seen = new Set<string>();
      order.forEach((id, index) => {
        if (seen.has(id)) {
          ctx.addIssue({
            code: "custom",
            path: [path, index],
            message: `Duplicate element id: ${id}`,
          });
        }
        seen.add(id);
        if (!graphic.elements[id]) {
          ctx.addIssue({
            code: "custom",
            path: [path, index],
            message: `Unknown element reference: ${id}`,
          });
        }
      });
      for (const key of keys) {
        if (!seen.has(key)) {
          ctx.addIssue({
            code: "custom",
            path: [path],
            message: `Element is missing from ${path}: ${key}`,
          });
        }
      }
    };
    checkOrder(graphic.elementOrder, "elementOrder");
    checkOrder(graphic.readingOrder, "readingOrder");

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
      const { x, y, width, height } = element.rect;
      const right = x + width;
      const bottom = y + height;
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(width) ||
        !Number.isFinite(height) ||
        Math.abs(x) > GRAPHIC_COORDINATE_LIMIT ||
        Math.abs(y) > GRAPHIC_COORDINATE_LIMIT ||
        width > GRAPHIC_DIMENSION_LIMIT ||
        height > GRAPHIC_DIMENSION_LIMIT ||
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
        continue;
      }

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
      const link = element.linkedQuote;
      if (!link) continue;
      if (element.role !== "quote" || link.quoteId !== key) {
        ctx.addIssue({
          code: "custom",
          path: [...path, "linkedQuote"],
          message: "A quote link must be owned by its quote element",
        });
      }
      const attribution = graphic.elements[link.attributionId];
      if (attribution?.kind !== "text" || attribution.role !== "attribution") {
        ctx.addIssue({
          code: "custom",
          path: [...path, "linkedQuote", "attributionId"],
          message: "A quote link requires an attribution element",
        });
      }
    }
    if (imageCount > GRAPHIC_IMAGES_MAX) {
      ctx.addIssue({
        code: "custom",
        path: ["elements"],
        message: `GraphicContentV2 supports at most ${GRAPHIC_IMAGES_MAX} image elements`,
      });
    }
  });

export type GraphicContentV2TextElement = z.infer<typeof graphicContentV2TextElementSchema>;
export type GraphicContentV2ImageElement = z.infer<typeof graphicContentV2ImageElementSchema>;
export type GraphicContentV2Element = z.infer<typeof graphicContentV2ElementSchema>;
export type GraphicContentV2 = z.infer<typeof graphicContentV2Schema>;
