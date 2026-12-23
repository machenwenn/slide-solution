import { TRPCError } from "@trpc/server";
import { currentGraphic, parseSlideData, type SlideData } from "@slide-solution/shared";
import { getMediaConfig } from "./media/config";

export function graphicWritesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.GRAPHIC_WRITES_ENABLED !== "true") return false;
  const media = getMediaConfig(env);
  return media.apiEnabled && media.storagePersistent && media.storageDir.length > 0;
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
): void {
  const previous = parseSlideData(existing);
  if (previous.type === "content" && previous.graphic !== undefined) {
    if (!currentGraphic(previous.graphic)) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Unsupported graphic schema versions cannot be rewritten",
      });
    }
    if (next.type !== "content" || next.graphic === undefined) {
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
