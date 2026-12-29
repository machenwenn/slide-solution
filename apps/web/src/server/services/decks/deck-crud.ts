import { TRPCError } from "@trpc/server";
import { parseSlideData } from "@slide-solution/shared";
import { prisma } from "../../db";
import { mediaWritesEnabled } from "../../graphic-writes";
import { getMediaConfig } from "../../media/config";
import { getMediaLibraryCapabilities } from "../../media/library/capabilities";
import { conflictOnStaleWrite, ownedDeck } from "./shared";

export async function deleteDeck(userId: string, deckId: string): Promise<{ id: string }> {
    const result = await prisma.deck.deleteMany({
        where: { id: deckId, ownerId: userId },
    });
    if (!result.count) throw new TRPCError({ code: "NOT_FOUND", message: "Deck not found" });
    return { id: deckId };
}

export async function listDecks(userId: string) {
    return prisma.deck.findMany({
        where: { ownerId: userId },
        orderBy: { createdAt: "desc" },
        include: { _count: { select: { slides: true } } },
    });
}

export async function createDeck(userId: string, title: string) {
    return prisma.deck.create({
        data: { title, ownerId: userId },
    });
}

export async function getDeck(userId: string, deckId: string) {
    await ownedDeck(userId, deckId);
    const deck = await prisma.deck.findUnique({
        where: { id: deckId },
        include: { slides: { orderBy: { position: "asc" } } },
    });
    if (!deck) throw new TRPCError({ code: "NOT_FOUND" });
    return {
        ...deck,
        mediaWritesEnabled: mediaWritesEnabled(),
        mediaCapabilities: getMediaLibraryCapabilities(getMediaConfig()),
        slides: deck.slides.map((s) => ({ ...s, data: parseSlideData(s.data) })),
    };
}

export async function renameDeck(userId: string, deckId: string, title: string, version: number) {
    await ownedDeck(userId, deckId);
    try {
        return await prisma.deck.update({
            where: { id: deckId, ownerId: userId, version },
            data: { title, version: { increment: 1 } },
        });
    } catch (error) {
        conflictOnStaleWrite(error);
    }
}
