import { TRPCError } from "@trpc/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
    contentMediaConcordanceError,
    deckTitleSchema,
    opaqueIdSchema,
    PRESENTATION_SLIDES_MAX,
    type SlideData,
    type SlideDefaultDataOptions,
    type SlideTypeName,
} from "@slide-solution/shared";
import { getSlideDefinition } from "@slide-solution/shared/authoring";
import { prisma } from "../../db";
import {
    slideMediaAssetIds,
} from "../../graphic-media";
import { getOwnedMediaDescriptors, MediaServiceError } from "../../media/lifecycle";

export const idSchema = z.object({ id: opaqueIdSchema });
export const positionSchema = z.number().int().min(0).max(PRESENTATION_SLIDES_MAX - 1);
export const titleSchema = deckTitleSchema;
export const versionSchema = z.number().int().min(0);

export function defaultSlideData(type: SlideTypeName, options?: SlideDefaultDataOptions): SlideData {
    const def = getSlideDefinition(type);
    if (!def) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `Unknown slide type: ${type}` });
    }
    return def.defaultData(options);
}

export async function ownedDeck(userId: string, deckId: string) {
    const deck = await prisma.deck.findUnique({ where: { id: deckId } });
    if (!deck || deck.ownerId !== userId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Deck not found" });
    }
    return deck;
}

export function conflictOnStaleWrite(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
        throw new TRPCError({
            code: "CONFLICT",
            message: "Modified in another tab",
        });
    }
    throw error;
}

export async function claimStructureVersion(
    tx: Prisma.TransactionClient,
    deckId: string,
    ownerId: string,
    expected: number,
): Promise<number> {
    const rows = await tx.$queryRaw<{ id: string; ownerId: string; structureVersion: number }[]>`
        SELECT "id", "ownerId", "structureVersion" FROM "Deck"
        WHERE "id" = ${deckId}
        FOR UPDATE`;
    const deck = rows[0];
    if (!deck || deck.ownerId !== ownerId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Deck not found" });
    }
    if (deck.structureVersion !== expected) {
        throw new TRPCError({
            code: "CONFLICT",
            message: "Slide structure modified in another tab",
        });
    }
    await tx.deck.update({
        where: { id: deckId },
        data: { structureVersion: { increment: 1 } },
    });
    return expected + 1;
}

export async function assertMediaRightsForSlides(
    tx: Prisma.TransactionClient,
    ownerId: string,
    slides: readonly { readonly data: SlideData; readonly imageId: string | null }[],
): Promise<void> {
    const assetIds = [...new Set(slides.flatMap((slide) =>
        slideMediaAssetIds(slide.data, slide.imageId)))];
    try {
        await getOwnedMediaDescriptors(tx, ownerId, assetIds, { lock: "key-share" });
    } catch (error) {
        if (error instanceof MediaServiceError) {
            throw new TRPCError({ code: "FORBIDDEN", message: "Media is not available to this owner" });
        }
        throw error;
    }
}

export async function assertMediaRights(
    tx: Prisma.TransactionClient,
    ownerId: string,
    data: SlideData,
    imageId: string | null,
): Promise<void> {
    return assertMediaRightsForSlides(tx, ownerId, [{ data, imageId }]);
}

export function assertMediaConcordance(data: SlideData, imageId: string | null): void {
    if (data.type !== "content") return;
    const error = contentMediaConcordanceError(data, imageId);
    if (error) throw new TRPCError({ code: "BAD_REQUEST", message: error });
}
