import { Prisma } from "@prisma/client";
import type { MediaAccessStore } from "./access";
import type { MediaRecord } from "./lifecycle";

const mediaColumns = Prisma.raw(`
  m.id, m."ownerId", m."storageKey", m.width, m.height, m.mime, m.size, m.state
`);

export class PrismaMediaAccessStore implements MediaAccessStore {
  constructor(private readonly db: Prisma.TransactionClient) {}

  async findOwnerMedia(userId: string, assetId: string): Promise<MediaRecord | null> {
    const rows = await this.db.$queryRaw<MediaRecord[]>`
      SELECT ${mediaColumns} FROM "Media" m
      WHERE m.id = ${assetId} AND m."ownerId" = ${userId} AND m.state = 'ready'
      LIMIT 1
    `;
    return rows[0] ?? null;
  }

  async findHostSessionMedia(
    userId: string,
    sessionId: string,
    assetId: string,
  ): Promise<MediaRecord | null> {
    const rows = await this.db.$queryRaw<MediaRecord[]>`
      SELECT ${mediaColumns}
      FROM "SessionSlide" ss
      JOIN "GameSession" g ON g.id = ss."sessionId"
      JOIN "Media" m ON m.id = ss."mediaId"
      WHERE ss."sessionId" = ${sessionId}
        AND g."hostId" = ${userId}
        AND ss."imageId" = ${assetId}
        AND m.id = ${assetId}
        AND m.state = 'ready'
      UNION
      SELECT ${mediaColumns}
      FROM "SessionSlideMediaReference" r
      JOIN "SessionSlide" ss ON ss."sessionId" = r."sessionId" AND ss.id = r."slideId"
      JOIN "GameSession" g ON g.id = ss."sessionId"
      JOIN "Media" m ON m.id = r."mediaId"
      WHERE r."sessionId" = ${sessionId}
        AND g."hostId" = ${userId}
        AND r."mediaId" = ${assetId}
        AND m.id = ${assetId}
        AND m.state = 'ready'
      LIMIT 1
    `;
    return rows[0] ?? null;
  }

  async findPublicSessionMedia(
    pin: string,
    sessionId: string | undefined,
    slideId: string,
    assetId: string,
  ): Promise<MediaRecord | null> {
    const rows = await this.db.$queryRaw<MediaRecord[]>`
      SELECT ${mediaColumns}
      FROM "SessionSlide" ss
      JOIN "GameSession" g ON g.id = ss."sessionId"
      JOIN "Media" m ON m.id = ss."mediaId"
      WHERE g.pin = ${pin}
        AND (${sessionId ?? null}::text IS NULL OR g.id = ${sessionId ?? null})
        AND g.status = 'running'
        AND g.phase IN ('show', 'locked', 'reveal')
        AND g."currentSlideIndex" = ss.position
        AND ss.id = ${slideId}
        AND ss."imageId" = ${assetId}
        AND m.id = ${assetId}
        AND m.state = 'ready'
      UNION
      SELECT ${mediaColumns}
      FROM "SessionSlideMediaReference" r
      JOIN "SessionSlide" ss ON ss."sessionId" = r."sessionId" AND ss.id = r."slideId"
      JOIN "GameSession" g ON g.id = ss."sessionId"
      JOIN "Media" m ON m.id = r."mediaId"
      WHERE g.pin = ${pin}
        AND (${sessionId ?? null}::text IS NULL OR g.id = ${sessionId ?? null})
        AND g.status = 'running'
        AND g.phase IN ('show', 'locked', 'reveal')
        AND g."currentSlideIndex" = ss.position
        AND ss.id = ${slideId}
        AND r."mediaId" = ${assetId}
        AND m.id = ${assetId}
        AND m.state = 'ready'
      LIMIT 1
    `;
    return rows[0] ?? null;
  }
}
