export const MEDIA_LIBRARY_DEFAULT_LIMIT = 24;
export const MEDIA_LIBRARY_MAX_LIMIT = 48;
export const MEDIA_LIBRARY_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const MEDIA_LIBRARY_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".gif"] as const;

export interface MediaLibraryCursor {
  readonly createdAt: Date;
  readonly id: string;
}

export interface MediaLibraryQuery {
  readonly limit?: string | null;
  readonly cursor?: string | null;
}

export interface MediaLibraryRecord {
  readonly id: string;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly createdAt: Date;
}

export interface MediaLibraryItem {
  readonly assetId: string;
  readonly mime: string;
  readonly width: number;
  readonly height: number;
  readonly createdAt: string;
}

export interface MediaLibraryPage {
  readonly items: MediaLibraryItem[];
  readonly nextCursor: string | null;
}

export interface MediaLibraryListInput {
  readonly ownerId: string;
  readonly limit: number;
  readonly cursor: MediaLibraryCursor | null;
}

export interface MediaLibraryStore {
  list(input: MediaLibraryListInput): Promise<MediaLibraryRecord[]>;
}
