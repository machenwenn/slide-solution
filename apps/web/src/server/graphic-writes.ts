import { isAbsolute } from "node:path";
import { TRPCError } from "@trpc/server";
import {
  contentGraphic,
  contentLaunchError,
  currentGraphicDocument,
  parseSlideData,
  type SlideData,
} from "@slide-solution/shared";
import { getMediaConfig } from "./media/config";

export function contentWritesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.GRAPHIC_WRITES_ENABLED === "true";
}

export function graphicWritesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!contentWritesEnabled(env)) return false;
  const media = getMediaConfig(env);
  return media.apiEnabled && media.storagePersistent && isAbsolute(media.storageDir);
}

export function contentGraphicV2WritesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CONTENT_GRAPHIC_V2_WRITES_ENABLED === "true" && contentWritesEnabled(env);
}

function assertMediaWriteCapability(
  graphic: contentGraphic.GraphicContentDocument,
  enabled: boolean,
): void {
  const required = graphic.schemaVersion === 1 || contentGraphic.graphicMediaReferences(graphic).length > 0;
  if (required && !enabled) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Graphic media writes are disabled" });
  }
}

export function assertGraphicDataWritable(
  data: SlideData,
  enabled?: boolean,
  version2Enabled = contentGraphicV2WritesEnabled(),
  mediaEnabled = graphicWritesEnabled(),
): void {
  if (data.type !== "content" || data.graphic === undefined) return;
  const graphic = currentGraphicDocument(data.graphic);
  if (!graphic) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Unsupported graphic schema versions cannot be written",
    });
  }
  const writeEnabled = enabled ?? (graphic.schemaVersion === 2
    ? contentWritesEnabled()
    : graphicWritesEnabled());
  if (!writeEnabled) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Graphic writes are disabled" });
  }
  if (graphic.schemaVersion === 2 && !version2Enabled) {
    throw new TRPCError({ code: "FORBIDDEN", message: "GraphicContentV2 writes are disabled" });
  }
  assertMediaWriteCapability(graphic, mediaEnabled);
}

export function assertGraphicTransitionWritable(
  existing: unknown,
  next: SlideData,
  enabled?: boolean,
  graphicConversionUndo = false,
  version2Enabled = contentGraphicV2WritesEnabled(),
  mediaEnabled = graphicWritesEnabled(),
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
    const writeEnabled = enabled ?? (previousGraphic.schemaVersion === 2
      ? contentWritesEnabled()
      : graphicWritesEnabled());
    if (previousGraphic.schemaVersion === 2) {
      if (!writeEnabled || !version2Enabled) {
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
      if (!writeEnabled) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Graphic writes are disabled" });
      }
    }
    assertMediaWriteCapability(previousGraphic, mediaEnabled);
  }
  assertGraphicDataWritable(next, enabled, version2Enabled, mediaEnabled);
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
