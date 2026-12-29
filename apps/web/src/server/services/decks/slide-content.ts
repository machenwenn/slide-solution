import { TRPCError } from "@trpc/server";
import {
    effectiveSlideTimer,
    hasSlideTimer,
    isQuizCategory,
    normalizeSpeakerNote,
    type SlideData,
    type SlideTypeName,
} from "@slide-solution/shared";
import type { ContentCompositionLayout } from "@slide-solution/shared/authoring";
import { prisma } from "../../db";
import { insertSlideOrder } from "../../deck-order";
import { persistSlideOrder } from "../../deck-order-persistence";
import {
    assertGraphicDataWritable,
    assertGraphicTransitionWritable,
} from "../../graphic-writes";
import { syncSlideMediaReferences } from "../../graphic-media";
import {
    claimOperationKey,
    recordOperationResult,
    replayedSlides,
} from "./operation-registry";
import {
    assertMediaConcordance,
    assertMediaRights,
    claimStructureVersion,
    conflictOnStaleWrite,
    defaultSlideData,
    ownedDeck,
} from "./shared";

export interface AddSlideInput {
    deckId: string;
    type: SlideTypeName;
    data?: SlideData;
    contentLayout?: ContentCompositionLayout;
    imageId?: string | null;
    structureVersion: number;
    operationKey: string;
}

export interface UpdateSlideInput {
    deckId: string;
    slideId: string;
    data: SlideData;
    timerSeconds?: number | null;
    imageId?: string | null;
    version: number;
}

export interface UpdateSpeakerNoteInput {
    deckId: string;
    slideId: string;
    note: string | null;
    version: number;
}

export interface RestoreSlideInput {
    deckId: string;
    structureVersion: number;
    position: number;
    type: SlideTypeName;
    data: SlideData;
    timerSeconds?: number | null;
    speakerNotes: string | null;
    imageId?: string | null;
    operationKey: string;
}

export async function addSlide(userId: string, input: AddSlideInput) {
    const suppliedData = input.data;
    if (input.type !== "content" && (
        suppliedData !== undefined || input.imageId != null || input.contentLayout !== undefined
    )) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Initial data, layouts and images are content-only" });
    }
    if (suppliedData !== undefined && input.contentLayout !== undefined) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Initial data and content layout are mutually exclusive" });
    }
    if (suppliedData !== undefined && suppliedData.type !== input.type) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Slide type cannot change" });
    }
    const deck = await ownedDeck(userId, input.deckId);
    return prisma.$transaction(async (tx) => {
        const claim = await claimOperationKey(tx, {
            key: input.operationKey,
            deckId: deck.id,
            ownerId: userId,
            kind: "add",
            payload: {
                type: input.type,
                data: input.data,
                contentLayout: input.contentLayout,
                imageId: input.imageId,
            },
        });
        if (claim.replayed && "slideIds" in claim.replayed) {
            const rows = await replayedSlides(tx, deck.id, claim.replayed.slideIds);
            const first = rows[0];
            if (!first) throw new TRPCError({ code: "CONFLICT", message: "Replayed add is gone" });
            return {
                ...first,
                createdSlideIds: claim.replayed.slideIds,
                createdSlides: rows,
                structureVersion: claim.replayed.structureVersion,
            };
        }
        const initialData = suppliedData ?? defaultSlideData(input.type, {
            contentLayout: input.contentLayout,
        });
        if (initialData.type !== input.type) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Slide type cannot change" });
        }
        assertGraphicDataWritable(initialData);
        assertMediaConcordance(initialData, input.imageId ?? null);
        const newVersion = await claimStructureVersion(
            tx,
            deck.id,
            userId,
            input.structureVersion,
        );
        const count = await tx.slide.count({ where: { deckId: deck.id } });
        const timerSeconds = effectiveSlideTimer(input.type, null);
        await assertMediaRights(tx, userId, initialData, input.imageId ?? null);
        const slide = await tx.slide.create({
            data: {
                deckId: deck.id,
                position: count,
                type: input.type,
                data: initialData,
                imageId: input.imageId ?? null,
                timerSeconds,
            },
        });
        await syncSlideMediaReferences(tx, slide.id, initialData);
        const createdIds = [slide.id];
        const createdSlides = [slide];
        if (isQuizCategory(input.type)) {
            const leaderboard = await tx.slide.create({
                data: {
                    deckId: deck.id,
                    position: count + 1,
                    type: "leaderboard",
                    data: defaultSlideData("leaderboard"),
                    timerSeconds: null,
                },
            });
            createdIds.push(leaderboard.id);
            createdSlides.push(leaderboard);
        }
        await recordOperationResult(tx, input.operationKey, {
            slideIds: createdIds,
            structureVersion: newVersion,
        });
        return {
            ...slide,
            createdSlideIds: createdIds,
            createdSlides,
            structureVersion: newVersion,
        };
    });
}

export async function updateSlide(userId: string, input: UpdateSlideInput) {
    const deck = await ownedDeck(userId, input.deckId);
    return prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{
            id: string;
            deckId: string;
            type: string;
            data: unknown;
            imageId: string | null;
            timerSeconds: number | null;
            version: number;
        }[]>`
            SELECT id, "deckId", type, data, "imageId", "timerSeconds", version
            FROM "Slide"
            WHERE id = ${input.slideId} AND "deckId" = ${deck.id}
            FOR UPDATE
        `;
        const slide = rows[0];
        if (!slide) {
            throw new TRPCError({ code: "NOT_FOUND", message: "Slide not found" });
        }
        if (slide.type !== input.data.type) {
            throw new TRPCError({
                code: "BAD_REQUEST",
                message: "Slide type cannot change",
            });
        }
        assertGraphicTransitionWritable(
            slide.data,
            input.data,
        );
        const imageId = input.imageId === undefined ? slide.imageId : input.imageId;
        assertMediaConcordance(input.data, imageId);
        await assertMediaRights(tx, userId, input.data, imageId);
        if (hasSlideTimer(slide.type) && input.timerSeconds == null) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "A slide duration is required" });
        }
        const timerSeconds = effectiveSlideTimer(slide.type, input.timerSeconds ?? null);
        try {
            const updated = await tx.slide.update({
                where: { id: slide.id, deckId: deck.id, version: input.version },
                data: {
                    data: input.data,
                    imageId,
                    timerSeconds,
                    version: { increment: 1 },
                },
            });
            await syncSlideMediaReferences(tx, slide.id, input.data);
            return updated;
        } catch (error) {
            conflictOnStaleWrite(error);
        }
    });
}

export async function updateSpeakerNote(userId: string, input: UpdateSpeakerNoteInput) {
    const deck = await ownedDeck(userId, input.deckId);
    const slide = await prisma.slide.findUnique({
        where: { id: input.slideId },
        select: { id: true, deckId: true },
    });
    if (!slide || slide.deckId !== deck.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Slide not found" });
    }
    try {
        const updated = await prisma.slide.update({
            where: { id: slide.id, deckId: deck.id, version: input.version },
            data: {
                speakerNotes: normalizeSpeakerNote(input.note),
                version: { increment: 1 },
            },
            select: { id: true, speakerNotes: true, version: true },
        });
        return updated;
    } catch (error) {
        conflictOnStaleWrite(error);
    }
}

export async function restoreSlide(userId: string, input: RestoreSlideInput) {
    const deck = await ownedDeck(userId, input.deckId);
    if (input.data.type !== input.type) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Slide type cannot change" });
    }
    assertGraphicDataWritable(input.data);
    assertMediaConcordance(input.data, input.imageId ?? null);
    if (hasSlideTimer(input.type) && input.timerSeconds == null) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "A slide duration is required" });
    }
    return prisma.$transaction(async (tx) => {
        const claim = await claimOperationKey(tx, {
            key: input.operationKey,
            deckId: deck.id,
            ownerId: userId,
            kind: "restore",
            payload: {
                position: input.position,
                type: input.type,
                data: input.data,
                timerSeconds: input.type === "content" ? null : input.timerSeconds ?? null,
                speakerNotes: input.speakerNotes,
                imageId: input.imageId ?? null,
            },
        });
        if (claim.replayed && "slideIds" in claim.replayed) {
            const rows = await replayedSlides(tx, deck.id, claim.replayed.slideIds);
            const first = rows[0];
            if (!first) throw new TRPCError({ code: "CONFLICT", message: "Replayed restore is gone" });
            return first;
        }
        const newVersion = await claimStructureVersion(
            tx,
            deck.id,
            userId,
            input.structureVersion,
        );
        await assertMediaRights(tx, userId, input.data, input.imageId ?? null);
        const existing = await tx.slide.findMany({
            where: { deckId: deck.id },
            orderBy: { position: "asc" },
            select: { id: true, position: true },
        });
        const created = await tx.slide.create({
            data: {
                deckId: deck.id,
                position: -(existing.length + 1),
                type: input.type,
                data: input.data,
                timerSeconds: effectiveSlideTimer(input.type, input.timerSeconds ?? null),
                speakerNotes: normalizeSpeakerNote(input.speakerNotes),
                imageId: input.imageId ?? null,
            },
        });
        await syncSlideMediaReferences(tx, created.id, input.data);
        const order = insertSlideOrder(
            existing.map((slide) => slide.id),
            created.id,
            input.position,
        );
        await persistSlideOrder(
            tx,
            deck.id,
            order,
            [...existing, { id: created.id, position: created.position }],
        );
        await recordOperationResult(tx, input.operationKey, {
            slideIds: [created.id],
            structureVersion: newVersion,
        });
        return tx.slide.findUniqueOrThrow({ where: { id: created.id } });
    });
}
