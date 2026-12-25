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
    state: record.state,
    errorCode: record.errorCode,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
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
    const result = await prisma.media.aggregate({
      where: { ownerId },
      _sum: { size: true },
    });
    return result._sum.size ?? 0;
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

  async completeOperation(input: CompleteMediaImport): Promise<CompleteMediaImportResult> {
    return prisma.$transaction(async (tx) => {
      const claimed = await tx.mediaImportOperation.updateMany({
        where: {
          ownerId: input.ownerId,
          key: input.key,
          assetId: input.assetId,
          state: "processing",
        },
        data: { state: "ready", errorCode: null },
      });
      if (claimed.count !== 1) return "superseded";
      const usage = await tx.media.aggregate({
        where: { ownerId: input.ownerId },
        _sum: { size: true },
      });
      if ((usage._sum.size ?? 0) + input.image.size > input.maxOwnerBytes) {
        throw new MediaServiceError("MEDIA_QUOTA_EXCEEDED", "Media storage quota exceeded");
      }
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
      data: { state: "failed", errorCode },
    });
  }

  async getDescriptor(ownerId: string, assetId: string): Promise<MediaDescriptor> {
    return prisma.$transaction((tx) => getOwnedMediaDescriptor(tx, ownerId, assetId));
  }
}
