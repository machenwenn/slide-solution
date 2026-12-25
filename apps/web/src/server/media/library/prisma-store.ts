import type { Prisma } from "@prisma/client";
import {
  MEDIA_LIBRARY_MIME_TYPES,
  type MediaLibraryListInput,
  type MediaLibraryRecord,
  type MediaLibraryStore,
} from "./types";

export type MediaLibraryDatabase = Pick<Prisma.TransactionClient, "media">;

export class PrismaMediaLibraryStore implements MediaLibraryStore {
  constructor(private readonly db: MediaLibraryDatabase) {}

  async list(input: MediaLibraryListInput): Promise<MediaLibraryRecord[]> {
    const records = await this.db.media.findMany({
      where: {
        ownerId: input.ownerId,
        state: "ready",
        AND: [
          { storageKey: { not: null } },
          { storageKey: { not: "" } },
        ],
        width: { gt: 0 },
        height: { gt: 0 },
        size: { gt: 0 },
        mime: { in: [...MEDIA_LIBRARY_MIME_TYPES] },
        ...(input.cursor ? {
          OR: [
            { createdAt: { lt: input.cursor.createdAt } },
            { createdAt: input.cursor.createdAt, id: { lt: input.cursor.id } },
          ],
        } : {}),
      },
      select: {
        id: true,
        mime: true,
        width: true,
        height: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.limit,
    });
    return records.flatMap((record) => {
      if (
        record.width === null ||
        record.height === null ||
        record.width <= 0 ||
        record.height <= 0
      ) return [];
      return [{
        id: record.id,
        mime: record.mime,
        width: record.width,
        height: record.height,
        createdAt: record.createdAt,
      }];
    });
  }
}
