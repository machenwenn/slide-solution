import { Prisma } from "@prisma/client";
import type { MediaImportOperation as PrismaMediaImportOperation } from "@prisma/client";
import { prisma } from "../db";
import { getOwnedMediaDescriptor, MediaServiceError, type MediaDescriptor } from "./lifecycle";
import type {
  ClaimMediaImport,
  ClaimMediaImportResult,
  CompleteMediaImport,
  CompleteMediaImportResult,
  MediaImportOperation,
  MediaImportStore,
  ReserveMediaImport,
  ReserveMediaImportResult,
} from "./import-types";

function toOperation(record: PrismaMediaImportOperation): MediaImportOperation {
  if (record.state !== "processing" && record.state !== "ready" && record.state !== "failed") {
    throw new Error("Unknown media import operation state");
  }
  return {
    ownerId: record.ownerId,
    key: record.key,
    deckId: record.deckId,
    payloadHash: record.payloadHash,
    assetId: record.assetId,
    storageKey: record.storageKey,
    reservedBytes: record.reservedBytes,
    state: record.state,
    errorCode: record.errorCode,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

async function lockOwner(tx: Prisma.TransactionClient, ownerId: string): Promise<void> {
  const owners = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "User" WHERE "id" = ${ownerId} FOR UPDATE
  `;
  if (!owners[0]) throw new MediaServiceError("MEDIA_NOT_FOUND", "Owner not found");
}

async function storedUsage(
  tx: Prisma.TransactionClient,
  ownerId: string,
  excludedOperationKey?: string,
): Promise<number> {
  const media = await tx.media.aggregate({
    where: { ownerId },
    _sum: { size: true },
  });
  const reservations = await tx.mediaImportOperation.aggregate({
    where: {
      ownerId,
      state: "processing",
      ...(excludedOperationKey ? { key: { not: excludedOperationKey } } : {}),
    },
    _sum: { reservedBytes: true },
  });
  return (media._sum.size ?? 0) + (reservations._sum.reservedBytes ?? 0);
}

export class PrismaMediaImportStore implements MediaImportStore {
  async assertDeckOwnership(ownerId: string, deckId: string): Promise<void> {
    const deck = await prisma.deck.findFirst({
      where: { id: deckId, ownerId },
      select: { id: true },
    });
    if (!deck) throw new MediaServiceError("MEDIA_NOT_FOUND", "Deck not found");
  }

  async getStorageUsage(ownerId: string): Promise<number> {
    return prisma.$transaction((tx) => storedUsage(tx, ownerId));
  }

  async reconcileStaleOperations(ownerId: string, staleBefore: number): Promise<void> {
    await prisma.mediaImportOperation.updateMany({
      where: {
        ownerId,
        state: "processing",
        updatedAt: { lt: new Date(staleBefore) },
      },
      data: {
        state: "failed",
        errorCode: "MEDIA_IMPORT_FAILED",
        reservedBytes: 0,
      },
    });
  }

  async getOperation(ownerId: string, key: string): Promise<MediaImportOperation | null> {
    const record = await prisma.mediaImportOperation.findUnique({
      where: { ownerId_key: { ownerId, key } },
    });
    return record ? toOperation(record) : null;
  }

  async claimOperation(
    candidate: ClaimMediaImport,
    expectedUpdatedAt?: number,
  ): Promise<ClaimMediaImportResult> {
    try {
      return await prisma.$transaction(async (tx) => {
        const existing = await tx.mediaImportOperation.findUnique({
          where: { ownerId_key: { ownerId: candidate.ownerId, key: candidate.key } },
        });
        if (!existing) {
          await tx.mediaImportOperation.create({ data: { ...candidate, state: "processing" } });
          return "claimed";
        }
        if (existing.deckId !== candidate.deckId || existing.payloadHash !== candidate.payloadHash) {
          return "conflict";
        }
        if (existing.state === "ready" || expectedUpdatedAt === undefined) return "exists";
        if (existing.updatedAt.getTime() !== expectedUpdatedAt) return "exists";
        const updated = await tx.mediaImportOperation.updateMany({
          where: {
            ownerId: candidate.ownerId,
            key: candidate.key,
            state: existing.state,
            updatedAt: existing.updatedAt,
          },
          data: {
            deckId: candidate.deckId,
            payloadHash: candidate.payloadHash,
            assetId: candidate.assetId,
            storageKey: candidate.storageKey,
            reservedBytes: 0,
            state: "processing",
            errorCode: null,
          },
        });
        return updated.count === 1 ? "claimed" : "exists";
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return "exists";
      }
      throw error;
    }
  }

  async reserveOperation(input: ReserveMediaImport): Promise<ReserveMediaImportResult> {
    if (!Number.isSafeInteger(input.reservedBytes) || input.reservedBytes < 0) {
      throw new MediaServiceError("MEDIA_INVALID_INPUT", "Invalid normalized media size");
    }
    return prisma.$transaction(async (tx) => {
      await lockOwner(tx, input.ownerId);
      const usage = await storedUsage(tx, input.ownerId, input.key);
      if (usage + input.reservedBytes > input.maxOwnerBytes) {
        throw new MediaServiceError("MEDIA_QUOTA_EXCEEDED", "Media storage quota exceeded");
      }
      const updated = await tx.mediaImportOperation.updateMany({
        where: {
          ownerId: input.ownerId,
          key: input.key,
          assetId: input.assetId,
          state: "processing",
          reservedBytes: 0,
        },
        data: { reservedBytes: input.reservedBytes },
      });
      return updated.count === 1 ? "reserved" : "superseded";
    });
  }

  async completeOperation(input: CompleteMediaImport): Promise<CompleteMediaImportResult> {
    return prisma.$transaction(async (tx) => {
      await lockOwner(tx, input.ownerId);
      const existing = await tx.mediaImportOperation.findFirst({
        where: {
          ownerId: input.ownerId,
          key: input.key,
          assetId: input.assetId,
          state: "processing",
        },
        select: { reservedBytes: true },
      });
      if (!existing || existing.reservedBytes !== input.image.size) return "superseded";
      const usage = await storedUsage(tx, input.ownerId, input.key);
      if (usage + input.image.size > input.maxOwnerBytes) {
        throw new MediaServiceError("MEDIA_QUOTA_EXCEEDED", "Media storage quota exceeded");
      }
      const claimed = await tx.mediaImportOperation.updateMany({
        where: {
          ownerId: input.ownerId,
          key: input.key,
          assetId: input.assetId,
          state: "processing",
          reservedBytes: input.image.size,
        },
        data: { state: "ready", reservedBytes: 0, errorCode: null },
      });
      if (claimed.count !== 1) return "superseded";
      await tx.media.create({
        data: {
          id: input.assetId,
          path: input.storageKey,
          storageKey: input.storageKey,
          mime: input.image.mime,
          size: input.image.size,
          width: input.image.width,
          height: input.image.height,
          state: "ready",
          ownerId: input.ownerId,
          ownerDeckId: input.deckId,
        },
      });
      return "completed";
    });
  }

  async failOperation(
    ownerId: string,
    key: string,
    assetId: string,
    errorCode: string,
  ): Promise<void> {
    await prisma.mediaImportOperation.updateMany({
      where: { ownerId, key, assetId, state: "processing" },
      data: { state: "failed", errorCode, reservedBytes: 0 },
    });
  }

  async getDescriptor(ownerId: string, assetId: string): Promise<MediaDescriptor> {
    return prisma.$transaction((tx) => getOwnedMediaDescriptor(tx, ownerId, assetId));
  }
}
