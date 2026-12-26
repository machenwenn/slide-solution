import { isAbsolute } from "node:path";
import { TRPCError } from "@trpc/server";
import {
  contentLaunchError,
  currentGraphicDocument,
  parseSlideData,
  type SlideData,
} from "@slide-solution/shared";
import { getMediaConfig } from "./media/config";

export function graphicWritesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.GRAPHIC_WRITES_ENABLED !== "true") return false;
  const media = getMediaConfig(env);
  return media.apiEnabled && media.storagePersistent && isAbsolute(media.storageDir);
}

export function contentGraphicV2WritesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CONTENT_GRAPHIC_V2_WRITES_ENABLED === "true" && graphicWritesEnabled(env);
}

export function assertGraphicDataWritable(
  data: SlideData,
  enabled = graphicWritesEnabled(),
  version2Enabled = contentGraphicV2WritesEnabled(),
): void {
  if (data.type !== "content" || data.graphic === undefined) return;
  const graphic = currentGraphicDocument(data.graphic);
  if (!graphic) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Unsupported graphic schema versions cannot be written",
    });
  }
  if (!enabled) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Graphic writes are disabled" });
  }
  if (graphic.schemaVersion === 2 && !version2Enabled) {
    throw new TRPCError({ code: "FORBIDDEN", message: "GraphicContentV2 writes are disabled" });
  }
}

export function assertGraphicTransitionWritable(
  existing: unknown,
  next: SlideData,
  enabled = graphicWritesEnabled(),
  graphicConversionUndo = false,
  version2Enabled = contentGraphicV2WritesEnabled(),
): void {
  const previous = parseSlideData(existing);
  if (previous.type === "content" && previous.graphic !== undefined) {
    const previousGraphic = currentGraphicDocument(previous.graphic);
    if (!previousGraphic) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Unsupported graphic schema versions cannot be rewritten",
      });
    }
    if (previousGraphic.schemaVersion === 2) {
      if (!enabled || !version2Enabled) {
        throw new TRPCError({ code: "FORBIDDEN", message: "GraphicContentV2 writes are disabled" });
      }
      const nextGraphic = next.type === "content" && next.graphic !== undefined
        ? currentGraphicDocument(next.graphic)
        : null;
      const conversionUndo = graphicConversionUndo && nextGraphic?.schemaVersion === 1;
      if (nextGraphic?.schemaVersion !== 2 && !conversionUndo) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "GraphicContentV2 history restoration is not active",
        });
      }
    } else {
      const conversionUndo = graphicConversionUndo && next.type === "content" && next.graphic === undefined;
      if (!conversionUndo && (next.type !== "content" || next.graphic === undefined)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "An existing graphic field cannot be removed",
        });
      }
      if (!enabled) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Graphic writes are disabled" });
      }
    }
  }
  assertGraphicDataWritable(next, enabled, version2Enabled);
}

export function assertGraphicLaunchReadable(data: SlideData): void {
  if (data.type === "content" && data.graphic !== undefined && !currentGraphicDocument(data.graphic)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Unsupported graphic schema versions cannot be presented",
    });
  }
}

export function assertGraphicLaunchReady(data: SlideData, imageId: string | null): void {
  assertGraphicLaunchReadable(data);
  if (data.type !== "content") return;
  const error = contentLaunchError(data, imageId);
  if (error) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Graphic launch check failed: ${error}` });
  }
}
