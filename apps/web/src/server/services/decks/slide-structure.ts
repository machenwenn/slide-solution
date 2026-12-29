import { TRPCError } from "@trpc/server";
import {
    effectiveSlideTimer,
    hasSlideTimer,
    normalizeSpeakerNote,
    type SlideData,
    type SlideTypeName,
} from "@slide-solution/shared";
import { prisma } from "../../db";
import {
    insertSlideGroupOrder,
    moveSlideOrder,
    removeSlideOrder,
} from "../../deck-order";
import { persistSlideOrder } from "../../deck-order-persistence";
import { assertGraphicDataWritable } from "../../graphic-writes";
import { syncSlideMediaReferences } from "../../graphic-media";
import {
    claimOperationKey,
    recordOperationResult,
    replayedSlides,
} from "./operation-registry";
import {
    assertMediaConcordance,
    assertMediaRightsForSlides,
    claimStructureVersion,
    ownedDeck,
} from "./shared";

export interface DeleteSlideInput {
    deckId: string;
    slideId: string;
    structureVersion: number;
    operationKey: string;
}

export interface DeleteSlidesInput {
    deckId: string;
    slideIds: string[];
    structureVersion: number;
    operationKey: string;
}

export interface MoveSlideInput {
    deckId: string;
    slideId: string;
    toIndex: number;
    structureVersion: number;
    operationKey: string;
}

export interface RestoreSlidesMember {
    position: number;
    type: SlideTypeName;
    data: SlideData;
    timerSeconds?: number | null;
    speakerNotes: string | null;
    imageId?: string | null;
}

export interface RestoreSlidesInput {
    deckId: string;
    structureVersion: number;
    operationKey: string;
    slides: RestoreSlidesMember[];
}

export async function deleteSlide(userId: string, input: DeleteSlideInput): Promise<{ ok: true }> {
    const deck = await ownedDeck(userId, input.deckId);
    await prisma.$transaction(async (tx) => {
        const claim = await claimOperationKey(tx, {
            key: input.operationKey,
            deckId: deck.id,
            ownerId: userId,
            kind: "delete",
            payload: { slideId: input.slideId },
        });
        if (claim.replayed) return;
        await claimStructureVersion(tx, deck.id, userId, input.structureVersion);
        const slides = await tx.slide.findMany({
            where: { deckId: deck.id },
            orderBy: { position: "asc" },
        });
        const slide = slides.find((candidate) => candidate.id === input.slideId);
        if (!slide) {
            throw new TRPCError({ code: "NOT_FOUND", message: "Slide not found" });
        }
        const remainingIds = removeSlideOrder(slides.map((candidate) => candidate.id), [slide.id]);
        const remaining = slides.filter((candidate) => candidate.id !== slide.id);
        await tx.slide.delete({ where: { id: slide.id } });
        await persistSlideOrder(tx, deck.id, remainingIds, remaining);
        await recordOperationResult(tx, input.operationKey, { ok: true });
    });
    return { ok: true as const };
}

export async function deleteSlides(userId: string, input: DeleteSlidesInput): Promise<{ ok: true }> {
    const deck = await ownedDeck(userId, input.deckId);
    const slideIds = [...new Set(input.slideIds)].sort();
    await prisma.$transaction(async (tx) => {
        const claim = await claimOperationKey(tx, {
            key: input.operationKey,
            deckId: deck.id,
            ownerId: userId,
            kind: "deleteSlides",
            payload: { slideIds },
        });
        if (claim.replayed) return;
        await claimStructureVersion(tx, deck.id, userId, input.structureVersion);
        const slides = await tx.slide.findMany({
            where: { deckId: deck.id },
            orderBy: { position: "asc" },
        });
        const existingIds = new Set(slides.map((slide) => slide.id));
        if (slideIds.some((id) => !existingIds.has(id))) {
            throw new TRPCError({ code: "NOT_FOUND", message: "Slide not found" });
        }
        const remainingIds = removeSlideOrder(slides.map((slide) => slide.id), slideIds);
        const remaining = slides.filter((slide) => !slideIds.includes(slide.id));
        await tx.slide.deleteMany({ where: { deckId: deck.id, id: { in: slideIds } } });
        await persistSlideOrder(tx, deck.id, remainingIds, remaining);
        await recordOperationResult(tx, input.operationKey, { ok: true });
    });
    return { ok: true as const };
}

export async function moveSlide(userId: string, input: MoveSlideInput): Promise<{ ok: true }> {
    const deck = await ownedDeck(userId, input.deckId);
    await prisma.$transaction(async (tx) => {
        const claim = await claimOperationKey(tx, {
            key: input.operationKey,
            deckId: deck.id,
            ownerId: userId,
            kind: "move",
            payload: { slideId: input.slideId, toIndex: input.toIndex },
        });
        if (claim.replayed) return;
        await claimStructureVersion(tx, deck.id, userId, input.structureVersion);
        const slides = await tx.slide.findMany({
            where: { deckId: deck.id },
            orderBy: { position: "asc" },
        });
        const reordered = moveSlideOrder(
            slides.map((slide) => slide.id),
            input.slideId,
            input.toIndex,
        );
        if (!reordered) {
            throw new TRPCError({ code: "NOT_FOUND", message: "Slide not found" });
        }
        await persistSlideOrder(tx, deck.id, reordered, slides);
        await recordOperationResult(tx, input.operationKey, { ok: true });
    });
    return { ok: true as const };
}

export async function restoreSlides(userId: string, input: RestoreSlidesInput) {
    const deck = await ownedDeck(userId, input.deckId);
    for (const member of input.slides) {
        if (member.data.type !== member.type) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Slide type cannot change" });
        }
        assertGraphicDataWritable(member.data);
        assertMediaConcordance(member.data, member.imageId ?? null);
        if (hasSlideTimer(member.type) && member.timerSeconds == null) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "A slide duration is required" });
        }
    }
    return prisma.$transaction(async (tx) => {
        const claim = await claimOperationKey(tx, {
            key: input.operationKey,
            deckId: deck.id,
            ownerId: userId,
            kind: "restoreSlides",
            payload: {
                slides: input.slides.map((m) => ({
                    position: m.position,
                    type: m.type,
                    data: m.data,
                    timerSeconds: m.type === "content" ? null : m.timerSeconds ?? null,
                    speakerNotes: m.speakerNotes,
                    imageId: m.imageId ?? null,
                })),
            },
        });
        if (claim.replayed && "slideIds" in claim.replayed) {
            const rows = await replayedSlides(tx, deck.id, claim.replayed.slideIds);
            return {
                createdSlides: rows,
                createdSlideIds: claim.replayed.slideIds,
                structureVersion: claim.replayed.structureVersion,
            };
        }
        const newVersion = await claimStructureVersion(
            tx,
            deck.id,
            userId,
            input.structureVersion,
        );
        await assertMediaRightsForSlides(
            tx,
            userId,
            input.slides.map((member) => ({
                data: member.data,
                imageId: member.imageId ?? null,
            })),
        );
        const existing = await tx.slide.findMany({
            where: { deckId: deck.id },
            orderBy: { position: "asc" },
            select: { id: true, position: true },
        });
        const members = input.slides
            .map((m, index) => ({ m, index }))
            .sort((a, b) => a.m.position - b.m.position || a.index - b.index);
        const createdIds: string[] = Array.from({ length: input.slides.length }, () => "");
        const createdRows: { id: string; position: number }[] = [];
        for (const [k, { m, index }] of members.entries()) {
            const created = await tx.slide.create({
                data: {
                    deckId: deck.id,
                    position: -(existing.length + k + 1),
                    type: m.type,
                    data: m.data,
                    timerSeconds: effectiveSlideTimer(m.type, m.timerSeconds ?? null),
                    speakerNotes: normalizeSpeakerNote(m.speakerNotes),
                    imageId: m.imageId ?? null,
                },
            });
            await syncSlideMediaReferences(tx, created.id, m.data);
            createdIds[index] = created.id;
            createdRows.push({ id: created.id, position: created.position });
        }
        const insertions = input.slides.map((member, index) => {
            const id = createdIds[index];
            if (!id) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Restored row missing" });
            return { id, position: member.position };
        });
        const order = insertSlideGroupOrder(existing.map((slide) => slide.id), insertions);
        await persistSlideOrder(tx, deck.id, order, [...existing, ...createdRows]);
        await recordOperationResult(tx, input.operationKey, {
            slideIds: createdIds,
            structureVersion: newVersion,
        });
        const rows = await tx.slide.findMany({
            where: { deckId: deck.id, id: { in: createdIds } },
        });
        const byId = new Map(rows.map((r) => [r.id, r]));
        return {
            createdSlides: createdIds.map((id) => {
                const row = byId.get(id);
                if (!row) {
                    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Restored row missing" });
                }
                return row;
            }),
            createdSlideIds: createdIds,
            structureVersion: newVersion,
        };
    });
}
