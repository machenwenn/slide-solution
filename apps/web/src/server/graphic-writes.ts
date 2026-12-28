import { isAbsolute } from "node:path";
import { TRPCError } from "@trpc/server";
import {
  contentGraphic,
  contentLaunchError,
  currentGraphicDocument,
  parseSlideData,
  readContentSlide,
  type SlideData,
} from "@slide-solution/shared";
import { getMediaConfig } from "./media/config";

export function contentWritesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CONTENT_WRITES_ENABLED === "true";
}

export function mediaWritesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (!contentWritesEnabled(env)) return false;
  const media = getMediaConfig(env);
  return media.apiEnabled && media.storagePersistent && isAbsolute(media.storageDir);
}

function assertMediaWriteCapability(
  graphic: contentGraphic.GraphicContentDocument,
  enabled: boolean,
): void {
  const required = graphic.schemaVersion === 1 || contentGraphic.graphicMediaReferences(graphic).length > 0;
  if (required && !enabled) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Content media writes are disabled" });
  }
}

export function assertGraphicDataWritable(
  data: SlideData,
  enabled = contentWritesEnabled(),
  mediaEnabled = mediaWritesEnabled(),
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
    throw new TRPCError({ code: "FORBIDDEN", message: "Content writes are disabled" });
  }
  assertMediaWriteCapability(graphic, mediaEnabled);
}

export function assertGraphicTransitionWritable(
  existing: unknown,
  next: SlideData,
  enabled = contentWritesEnabled(),
  graphicConversionUndo = false,
  mediaEnabled = mediaWritesEnabled(),
  source?: { readonly slideId: string; readonly imageId: string | null },
): void {
  const previous = parseSlideData(existing);
  const nextGraphic = next.type === "content" && next.graphic !== undefined
    ? currentGraphicDocument(next.graphic)
    : null;
  if (source && previous.type === "content") {
    const reading = readContentSlide({
      slideId: source.slideId,
      data: previous,
      imageId: source.imageId,
    });
    if (reading.status === "review" && nextGraphic?.schemaVersion === 2) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: `Content normalization requires review: ${reading.reason}`,
      });
    }
  }
  if (previous.type === "content" && previous.graphic !== undefined) {
    const previousGraphic = currentGraphicDocument(previous.graphic);
    if (!previousGraphic) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Unsupported graphic schema versions cannot be rewritten",
      });
    }
    if (previousGraphic.schemaVersion === 2) {
      if (!enabled) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Content writes are disabled" });
      }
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
        throw new TRPCError({ code: "FORBIDDEN", message: "Content writes are disabled" });
      }
    }
    assertMediaWriteCapability(previousGraphic, mediaEnabled);
  }
  assertGraphicDataWritable(next, enabled, mediaEnabled);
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
