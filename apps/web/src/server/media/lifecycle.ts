import { Prisma } from "@prisma/client";

export interface MediaDescriptor {
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
  readonly mime: string;
}

export interface MediaRecord {
  readonly id: string;
  readonly ownerId: string | null;
  readonly storageKey: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly mime: string;
  readonly size: number;
  readonly state: string;
}

export type MediaServiceErrorCode =
  | "MEDIA_NOT_FOUND"
  | "MEDIA_NOT_READY"
  | "MEDIA_INCOMPLETE"
  | "MEDIA_INVALID_INPUT"
  | "MEDIA_UNSUPPORTED_FORMAT"
  | "MEDIA_ANIMATED"
  | "MEDIA_ANIMATION_FRAMES_EXCEEDED"
  | "MEDIA_TOO_LARGE"
  | "MEDIA_PIXELS_EXCEEDED"
  | "MEDIA_QUOTA_EXCEEDED"
  | "MEDIA_OPERATION_CONFLICT"
  | "MEDIA_IMPORT_IN_PROGRESS"
  | "MEDIA_IMPORT_FAILED"
  | "MEDIA_DECODE_FAILED"
  | "MEDIA_STORAGE_UNAVAILABLE"
  | "MEDIA_STORAGE_CONFLICT"
  | "MEDIA_API_DISABLED"
  | "METHOD_NOT_ALLOWED";

export class MediaServiceError extends Error {
  readonly code: MediaServiceErrorCode;

  constructor(code: MediaServiceErrorCode, message: string) {
    super(message);
    this.name = "MediaServiceError";
    this.code = code;
  }
}

export function toMediaDescriptor(media: MediaRecord): MediaDescriptor {
  if (media.state !== "ready") {
    throw new MediaServiceError("MEDIA_NOT_READY", "Media is not available");
  }
  if (
    !media.storageKey ||
    media.width === null ||
    media.height === null ||
    media.width <= 0 ||
    media.height <= 0 ||
    media.size <= 0
  ) {
    throw new MediaServiceError("MEDIA_INCOMPLETE", "Media metadata is incomplete");
  }
  return {
    assetId: media.id,
    width: media.width,
    height: media.height,
    mime: media.mime,
  };
}

const mediaRecordSelect = {
  id: true,
  ownerId: true,
  storageKey: true,
  width: true,
  height: true,
  mime: true,
  size: true,
  state: true,
} satisfies Prisma.MediaSelect;

export function validateOwnedMediaRecord(
  media: MediaRecord | null | undefined,
  ownerId: string,
  assetId: string,
): MediaRecord {
  if (!media || media.id !== assetId || media.ownerId !== ownerId) {
    throw new MediaServiceError("MEDIA_NOT_FOUND", "Media not found");
  }
  return media;
}

export async function getOwnedMedia(
  tx: Prisma.TransactionClient,
  ownerId: string,
  assetId: string,
): Promise<MediaRecord> {
  const media = await tx.media.findFirst({
    where: { id: assetId, ownerId },
    select: mediaRecordSelect,
  });
  return validateOwnedMediaRecord(media, ownerId, assetId);
}

export async function getOwnedMediaDescriptor(
  tx: Prisma.TransactionClient,
  ownerId: string,
  assetId: string,
): Promise<MediaDescriptor> {
  return toMediaDescriptor(await getOwnedMedia(tx, ownerId, assetId));
}

export function toOwnedMediaDescriptors(
  records: readonly MediaRecord[],
  ownerId: string,
  assetIds: readonly string[],
): Map<string, MediaDescriptor> {
  const byId = new Map(records.map((record) => [record.id, record]));
  return new Map([...new Set(assetIds)].map((assetId) => {
    const media = validateOwnedMediaRecord(byId.get(assetId), ownerId, assetId);
    return [assetId, toMediaDescriptor(media)] as const;
  }));
}

export async function getOwnedMediaDescriptors(
  tx: Prisma.TransactionClient,
  ownerId: string,
  assetIds: readonly string[],
  options: { readonly lock?: "key-share" } = {},
): Promise<Map<string, MediaDescriptor>> {
  const uniqueIds = [...new Set(assetIds)];
  if (uniqueIds.length === 0) return new Map();
  const records = options.lock === "key-share"
    ? await tx.$queryRaw<MediaRecord[]>`
        SELECT m.id, m."ownerId", m."storageKey", m.width, m.height, m.mime, m.size, m.state
        FROM "Media" m
        WHERE m."ownerId" = ${ownerId} AND m.id IN (${Prisma.join(uniqueIds)})
        FOR KEY SHARE
      `
    : await tx.media.findMany({
        where: { id: { in: uniqueIds }, ownerId },
        select: mediaRecordSelect,
      });
  return toOwnedMediaDescriptors(records, ownerId, uniqueIds);
}

export interface OrphanedSessionMediaReference {
  readonly sessionId: string;
  readonly slideId: string;
  readonly imageId: string;
  readonly elementId: string | null;
}

export async function listOrphanedSessionMediaReferences(
  tx: Prisma.TransactionClient,
): Promise<OrphanedSessionMediaReference[]> {
  return tx.$queryRaw<OrphanedSessionMediaReference[]>`
    SELECT ss."sessionId", ss.id AS "slideId", ss."imageId", NULL::text AS "elementId"
    FROM "SessionSlide" ss
    LEFT JOIN "Media" m ON m.id = ss."mediaId"
    WHERE ss."imageId" IS NOT NULL AND m.id IS NULL
    UNION
    SELECT r."sessionId", r."slideId", r."mediaId" AS "imageId", r."elementId"
    FROM "SessionSlideMediaReference" r
    LEFT JOIN "Media" m ON m.id = r."mediaId"
    WHERE m.id IS NULL
    ORDER BY "sessionId", "slideId", "elementId"
  `;
}

export interface MediaMetadataInventoryRow {
  readonly id: string;
  readonly ownerId: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly mime: string;
  readonly size: number;
  readonly state: string;
  readonly hasStorageKey: boolean;
  readonly slideReferences: number;
  readonly sessionReferences: number;
}

export async function listMediaMetadataInventory(
  tx: Prisma.TransactionClient,
): Promise<MediaMetadataInventoryRow[]> {
  return tx.$queryRaw<MediaMetadataInventoryRow[]>`
    SELECT
      m.id,
      m."ownerId",
      m.width,
      m.height,
      m.mime,
      m.size,
      m.state,
      (m."storageKey" IS NOT NULL AND btrim(m."storageKey") <> '') AS "hasStorageKey",
      (
        (SELECT COUNT(*)::int FROM "Slide" s WHERE s."imageId" = m.id) +
        (SELECT COUNT(*)::int FROM "SlideMediaReference" r WHERE r."mediaId" = m.id)
      ) AS "slideReferences",
      (
        (SELECT COUNT(*)::int FROM "SessionSlide" ss WHERE ss."mediaId" = m.id) +
        (SELECT COUNT(*)::int FROM "SessionSlideMediaReference" r WHERE r."mediaId" = m.id)
      ) AS "sessionReferences"
    FROM "Media" m
    ORDER BY m.id
  `;
}
