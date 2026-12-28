import { isAbsolute } from "node:path";
import { TRPCError } from "@trpc/server";
import {
  contentGraphic,
  contentLaunchError,
  currentGraphicDocument,
  type SlideData,
} from "@slide-solution/shared";
import { getMediaConfig } from "./media/config";

export function mediaWritesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const media = getMediaConfig(env);
  return media.apiEnabled && media.storagePersistent && isAbsolute(media.storageDir ?? "");
}

function assertMediaWriteCapability(
  graphic: contentGraphic.GraphicContentV2,
  enabled: boolean,
): void {
  if (contentGraphic.graphicMediaReferences(graphic).length > 0 && !enabled) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Content media writes are disabled" });
  }
}

function requireV2Graphic(data: SlideData): contentGraphic.GraphicContentV2 {
  const graphic = data.type === "content" && data.graphic !== undefined
    ? currentGraphicDocument(data.graphic)
    : null;
  if (!graphic || graphic.schemaVersion !== 2) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Only canonical GraphicContentV2 documents can be written",
    });
  }
  return graphic;
}

export function assertGraphicDataWritable(
  data: SlideData,
  mediaEnabled = mediaWritesEnabled(),
): void {
  if (data.type !== "content") return;
  const graphic = requireV2Graphic(data);
  assertMediaWriteCapability(graphic, mediaEnabled);
}

export function assertGraphicTransitionWritable(
  existing: unknown,
  next: SlideData,
  mediaEnabled = mediaWritesEnabled(),
): void {
  if (next.type === "content") {
    const graphic = requireV2Graphic(next);
    assertMediaWriteCapability(graphic, mediaEnabled);
  }
}

export function assertGraphicLaunchReadable(data: SlideData): void {
  if (data.type === "content" && data.graphic !== undefined) {
    const graphic = currentGraphicDocument(data.graphic);
    if (!graphic || graphic.schemaVersion !== 2) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Only canonical GraphicContentV2 documents can be presented",
      });
    }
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
