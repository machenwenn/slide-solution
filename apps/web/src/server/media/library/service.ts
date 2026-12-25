import { MediaServiceError } from "../lifecycle";
import {
  MEDIA_LIBRARY_DEFAULT_LIMIT,
  MEDIA_LIBRARY_MAX_LIMIT,
  type MediaLibraryCursor,
  type MediaLibraryPage,
  type MediaLibraryQuery,
  type MediaLibraryStore,
} from "./types";

function invalidQuery(message: string): MediaServiceError {
  return new MediaServiceError("MEDIA_INVALID_INPUT", message);
}

function parseLimit(raw: string | null | undefined): number {
  if (raw === null || raw === undefined) return MEDIA_LIBRARY_DEFAULT_LIMIT;
  if (!/^[1-9][0-9]*$/.test(raw)) {
    throw invalidQuery("The library limit must be a positive integer");
  }
  const limit = Number(raw);
  if (!Number.isSafeInteger(limit) || limit > MEDIA_LIBRARY_MAX_LIMIT) {
    throw invalidQuery(`The library limit must not exceed ${MEDIA_LIBRARY_MAX_LIMIT}`);
  }
  return limit;
}

function decodeCursor(raw: string | null | undefined): MediaLibraryCursor | null {
  if (raw === null || raw === undefined) return null;
  try {
    if (!raw || !/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error("Invalid encoding");
    const bytes = Buffer.from(raw, "base64url");
    if (bytes.toString("base64url") !== raw) throw new Error("Non-canonical encoding");
    const payload: unknown = JSON.parse(bytes.toString("utf8"));
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
      throw new Error("Invalid cursor");
    }
    const createdAt = (payload as Record<string, unknown>).createdAt;
    const id = (payload as Record<string, unknown>).id;
    if (typeof createdAt !== "string" || typeof id !== "string" || !id || id.length > 128) {
      throw new Error("Invalid cursor");
    }
    const date = new Date(createdAt);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== createdAt) {
      throw new Error("Invalid cursor date");
    }
    return { createdAt: date, id };
  } catch {
    throw invalidQuery("The library cursor is invalid");
  }
}

function encodeCursor(cursor: MediaLibraryCursor): string {
  return Buffer.from(JSON.stringify({
    createdAt: cursor.createdAt.toISOString(),
    id: cursor.id,
  }), "utf8").toString("base64url");
}

export class MediaLibraryService {
  constructor(private readonly store: MediaLibraryStore) {}

  async list(ownerId: string, query: MediaLibraryQuery = {}): Promise<MediaLibraryPage> {
    const limit = parseLimit(query.limit);
    const cursor = decodeCursor(query.cursor);
    const records = await this.store.list({ ownerId, limit: limit + 1, cursor });
    const pageRecords = records.slice(0, limit);
    const last = pageRecords[pageRecords.length - 1];
    return {
      items: pageRecords.map((record) => ({
        assetId: record.id,
        mime: record.mime,
        width: record.width,
        height: record.height,
        createdAt: record.createdAt.toISOString(),
      })),
      nextCursor: records.length > limit && last
        ? encodeCursor({ createdAt: last.createdAt, id: last.id })
        : null,
    };
  }
}
