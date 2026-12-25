import type { MediaLibraryPage, MediaPickerImage } from "./types";

export const MEDIA_PICKER_LIBRARY_LIMIT = 24;

export type MediaPickerFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseImage(value: unknown): MediaPickerImage {
  if (!isRecord(value)) throw new Error("MEDIA_IMPORT_FAILED");
  const { assetId, mime, width, height, createdAt } = value;
  if (
    typeof assetId !== "string" ||
    !assetId ||
    typeof mime !== "string" ||
    !mime.startsWith("image/") ||
    typeof width !== "number" ||
    !Number.isSafeInteger(width) ||
    width <= 0 ||
    typeof height !== "number" ||
    !Number.isSafeInteger(height) ||
    height <= 0 ||
    typeof createdAt !== "string" ||
    !Number.isFinite(new Date(createdAt).getTime())
  ) throw new Error("MEDIA_IMPORT_FAILED");
  return { assetId, mime, width, height, createdAt };
}

export function parseMediaLibraryPage(value: unknown): MediaLibraryPage {
  if (!isRecord(value) || !Array.isArray(value.items)) throw new Error("MEDIA_IMPORT_FAILED");
  const nextCursor = value.nextCursor;
  if (nextCursor !== null && typeof nextCursor !== "string") {
    throw new Error("MEDIA_IMPORT_FAILED");
  }
  return {
    items: value.items.map(parseImage),
    nextCursor,
  };
}

export async function requestMediaLibraryPage(
  fetcher: MediaPickerFetcher,
  cursor: string | null,
  signal: AbortSignal,
): Promise<MediaLibraryPage> {
  const query = new URLSearchParams({ limit: String(MEDIA_PICKER_LIBRARY_LIMIT) });
  if (cursor !== null) query.set("cursor", cursor);
  const response = await fetcher(`/api/media/library?${query.toString()}`, {
    method: "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal,
  });
  const body: unknown = await response.json();
  if (!response.ok) {
    const code = isRecord(body) && isRecord(body.error) && typeof body.error.code === "string"
      ? body.error.code
      : "MEDIA_IMPORT_FAILED";
    throw new Error(code);
  }
  return parseMediaLibraryPage(body);
}

export function mergeLibraryPages(
  current: readonly MediaPickerImage[],
  incoming: readonly MediaPickerImage[],
): MediaPickerImage[] {
  const merged = new Map<string, MediaPickerImage>();
  for (const image of [...current, ...incoming]) {
    if (!merged.has(image.assetId)) merged.set(image.assetId, image);
  }
  return [...merged.values()];
}
