import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { parseSlideData } from "@slide-solution/shared";
import { stableStringify } from "../../../lib/deck-draft-store";

export const OPERATION_RETENTION_MS = 24 * 60 * 60 * 1000;

export function payloadHash(input: unknown): string {
    return createHash("sha256").update(stableStringify(input)).digest("hex");
}

export async function claimOperationKey(
    tx: Prisma.TransactionClient,
    input: {
        key: string;
        deckId: string;
        ownerId: string;
        kind: string;
        payload: unknown;
    },
): Promise<{
    replayed: { slideIds: string[]; structureVersion: number } | { ok: true } | null;
}> {
    await tx.structuralOperation.deleteMany({
        where: { createdAt: { lt: new Date(Date.now() - OPERATION_RETENTION_MS) } },
    });
    const hash = payloadHash(input.payload);
    const claimed = await tx.$queryRaw<{ key: string }[]>`
        INSERT INTO "StructuralOperation" ("key", "deckId", "ownerId", "kind", "payloadHash", "resultJson", "createdAt")
        VALUES (${input.key}, ${input.deckId}, ${input.ownerId}, ${input.kind}, ${hash}, NULL, NOW())
        ON CONFLICT ("key") DO NOTHING
        RETURNING "key"`;
    if (claimed.length > 0) return { replayed: null };
    const existing = await tx.structuralOperation.findUnique({ where: { key: input.key } });
    if (
        !existing ||
        existing.ownerId !== input.ownerId ||
        existing.deckId !== input.deckId ||
        existing.kind !== input.kind ||
        existing.payloadHash !== hash
    ) {
        throw new TRPCError({
            code: "CONFLICT",
            message: "Operation key reused for a different request",
        });
    }
    if (!existing.resultJson) {
        await tx.structuralOperation.delete({ where: { key: input.key } });
        return { replayed: null };
    }
    return {
        replayed: JSON.parse(existing.resultJson) as
            | { slideIds: string[]; structureVersion: number }
            | { ok: true },
    };
}

export async function recordOperationResult(
    tx: Prisma.TransactionClient,
    key: string,
    result: { slideIds: string[]; structureVersion: number } | { ok: true },
): Promise<void> {
    await tx.structuralOperation.update({
        where: { key },
        data: { resultJson: JSON.stringify(result) },
    });
}

export async function replayedSlides(
    tx: Prisma.TransactionClient,
    deckId: string,
    slideIds: string[],
) {
    const rows = await tx.slide.findMany({ where: { deckId, id: { in: slideIds } } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return slideIds.map((id) => {
        const row = byId.get(id);
        if (!row) {
            throw new TRPCError({ code: "CONFLICT", message: "Replayed operation target is gone" });
        }
        return { ...row, data: parseSlideData(row.data) };
    });
}
