import type {
  MediaPickerCapabilities,
  MediaPickerTexts,
} from "./types";

export type MediaPickerFileError =
  | "MEDIA_MULTIPLE_FILES"
  | "MEDIA_INVALID_INPUT"
  | "MEDIA_UNSUPPORTED_FORMAT"
  | "MEDIA_TOO_LARGE";

export type MediaPickerFileValidation =
  | { readonly ok: true; readonly file: File }
  | { readonly ok: false; readonly error: MediaPickerFileError };

export interface MediaPickerDropEntry {
  readonly isFile: boolean;
  readonly isDirectory: boolean;
}

export interface MediaPickerDropItem {
  readonly kind: string;
  readonly type: string;
  getAsFile(): File | null;
  webkitGetAsEntry?(): MediaPickerDropEntry | null;
}

export interface MediaPickerDropData {
  readonly items: ArrayLike<MediaPickerDropItem>;
  readonly files: ArrayLike<File>;
}

export function nextTabIndex(key: string, current: number, count: number): number | null {
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowRight") return (current + 1) % count;
  if (key === "ArrowLeft") return (current - 1 + count) % count;
  return null;
}

export function validateFileSelection(
  files: readonly File[],
  capabilities: MediaPickerCapabilities,
): MediaPickerFileValidation {
  if (files.length > 1) return { ok: false, error: "MEDIA_MULTIPLE_FILES" };
  const file = files[0];
  if (!file || file.size <= 0) return { ok: false, error: "MEDIA_INVALID_INPUT" };
  if (file.size > capabilities.maxInputBytes) return { ok: false, error: "MEDIA_TOO_LARGE" };
  const mime = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  const acceptedMime = capabilities.acceptedMimeTypes.some((candidate) => candidate === mime);
  const acceptedExtension = capabilities.acceptedExtensions.some((extension) => name.endsWith(extension));
  if ((mime && !acceptedMime) || (!mime && !acceptedExtension)) {
    return { ok: false, error: "MEDIA_UNSUPPORTED_FORMAT" };
  }
  return { ok: true, file };
}

export function filesFromDrop(data: MediaPickerDropData): readonly File[] | null {
  const items = Array.from(data.items);
  if (items.length === 0) return Array.from(data.files);
  const files: File[] = [];
  for (const item of items) {
    if (item.kind !== "file") return null;
    const entry = item.webkitGetAsEntry?.();
    if (entry && (!entry.isFile || entry.isDirectory)) return null;
    const file = item.getAsFile();
    if (!file) return null;
    files.push(file);
  }
  return files;
}

export function mediaPickerErrorMessage(code: string, texts: MediaPickerTexts): string {
  if (code === "MEDIA_MULTIPLE_FILES") return texts.multipleFiles;
  if (code === "MEDIA_INVALID_INPUT") return texts.invalidFile;
  if (code === "MEDIA_ANIMATION_FRAMES_EXCEEDED") return texts.tooManyFrames;
  if (code === "MEDIA_QUOTA_EXCEEDED") return texts.quota;
  if (code === "MEDIA_RATE_LIMITED") return texts.rateLimited;
  if (code === "MEDIA_IMPORT_IN_PROGRESS") return texts.importInProgress;
  if (code === "MEDIA_UNAUTHORIZED" || code === "MEDIA_NOT_FOUND") return texts.unauthorized;
  if (code === "MEDIA_TOO_LARGE" || code === "MEDIA_PIXELS_EXCEEDED") return texts.tooLarge;
  if (
    code === "MEDIA_UNSUPPORTED_FORMAT" ||
    code === "MEDIA_ANIMATED" ||
    code === "MEDIA_DECODE_FAILED"
  ) return texts.unsupportedFormat;
  return texts.uploadError;
}
