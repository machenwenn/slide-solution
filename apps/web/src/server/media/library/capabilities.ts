import type { MediaConfig } from "../config";
import { MEDIA_LIBRARY_EXTENSIONS, MEDIA_LIBRARY_MIME_TYPES } from "./types";

export interface MediaLibraryCapabilities {
  readonly acceptedMimeTypes: readonly string[];
  readonly acceptedExtensions: readonly string[];
  readonly maxInputBytes: number;
  readonly maxAnimationFrames: number;
}

export function getMediaLibraryCapabilities(
  config: Pick<MediaConfig, "maxInputBytes" | "maxAnimationFrames">,
): MediaLibraryCapabilities {
  return {
    acceptedMimeTypes: [...MEDIA_LIBRARY_MIME_TYPES],
    acceptedExtensions: [...MEDIA_LIBRARY_EXTENSIONS],
    maxInputBytes: config.maxInputBytes,
    maxAnimationFrames: config.maxAnimationFrames,
  };
}
