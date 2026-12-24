import { isAbsolute } from "node:path";
import { TRPCError } from "@trpc/server";
import {
  contentLaunchError,
  currentGraphic,
  parseSlideData,
  type SlideData,
} from "@slide-solution/shared";
import { getMediaConfig } from "./media/config";

export function graphicWritesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.GRAPHIC_WRITES_ENABLED !== "true") return false;
  const media = getMediaConfig(env);
  return media.apiEnabled && media.storagePersistent && isAbsolute(media.storageDir);
}

export function assertGraphicDataWritable(
  data: SlideData,
  enabled = graphicWritesEnabled(),
): void {
  if (data.type !== "content" || data.graphic === undefined) return;
  if (!currentGraphic(data.graphic)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Unsupported graphic schema versions cannot be written",
    });
  }
  if (!enabled) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Graphic writes are disabled" });
  }
}

export function assertGraphicTransitionWritable(
  existing: unknown,
  next: SlideData,
  enabled = graphicWritesEnabled(),
  graphicConversionUndo = false,
): void {
  const previous = parseSlideData(existing);
  if (previous.type === "content" && previous.graphic !== undefined) {
    if (!currentGraphic(previous.graphic)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Unsupported graphic schema versions cannot be rewritten",
      });
    }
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
  assertGraphicDataWritable(next, enabled);
}

export function assertGraphicLaunchReadable(data: SlideData): void {
  if (data.type === "content" && data.graphic !== undefined && !currentGraphic(data.graphic)) {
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
