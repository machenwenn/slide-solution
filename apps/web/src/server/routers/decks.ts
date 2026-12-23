import { TRPCError } from "@trpc/server";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  assetIdSchema,
  effectiveSlideTimer,
  hasSlideTimer,
  normalizeSpeakerNote,
  SLIDE_TYPES,
  deckTitleSchema,
  getSlideDefinition,
  isQuizCategory,
  parseSlideData,
  slideDataSchema,
  slideTimerSchema,
  speakerNoteSchema,
  type SlideData,
  type SlideTypeName,
} from "@slide-solution/shared";
import { stableStringify } from "../../lib/deck-draft-store";
import { prisma } from "../db";
import { protectedProcedure, router } from "../trpc";

const idSchema = z.object({ id: z.string().min(1) });
// Title bounds come from packages/shared (deckTitleSchema) so the editor UI
// and this API enforce the same rule.
const titleSchema = deckTitleSchema;
// Expected entity version for optimistic concurrency. A mutation whose
// version no longer matches is rejected with CONFLICT, never applied
// last-write-win.
const versionSchema = z.number().int().min(0);

// Default authoring data comes from the slide type's own definition
// (SlideTypeDefinition.defaultData); no per-type switch here.
function defaultSlideData(type: SlideTypeName): SlideData {
  const def = getSlideDefinition(type);
  if (!def) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Unknown slide type: ${type}` });
  }
  return def.defaultData();
}

async function ownedDeck(userId: string, deckId: string) {
  const deck = await prisma.deck.findUnique({ where: { id: deckId } });
  if (!deck || deck.ownerId !== userId) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Deck not found" });
  }
  return deck;
}

/** Maps a failed conditional update (no row matched the expected version) to
 *  a CONFLICT. The atomic UPDATE ... RETURNING itself produces the returned
 *  row, so no independent read can pick up a version another tab wrote
 *  meanwhile. */
function conflictOnStaleWrite(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Modified in another tab",
    });
  }
  throw error;
}

/** Retention of idempotency registry rows (spec commit 5): 24 hours,
 *  purged opportunistically on the next structural operation. */
const OPERATION_RETENTION_MS = 24 * 60 * 60 * 1000;

/** Canonical payload hash for the idempotency registry: the mutation input
 *  without its operation key. Only the HASH is stored — private speaker
 *  notes are never copied into the registry. */
function payloadHash(input: unknown): string {
  return createHash("sha256").update(stableStringify(input)).digest("hex");
}

/**
 * Claims an operation key inside the caller's transaction (spec commit 5).
 * Returns the replayed result when this exact request was already executed
 * (identical owner, deck, kind and canonical payload hash) — BEFORE any
 * version check, so a response lost after the commit never duplicates an
 * effect. A key reused for a different payload is refused. The INSERT ...
 * ON CONFLICT DO NOTHING waits out a concurrent in-flight claim, so two
 * simultaneous identical requests produce exactly one effect.
 */
async function claimOperationKey(
  tx: Prisma.TransactionClient,
  input: {
    key: string;
    deckId: string;
    ownerId: string;
    kind: string;
    payload: unknown;
  },
): Promise<{ replayed: { slideIds: string[] } | { ok: true } | null }> {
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
    // The owning transaction rolled back: the key is free to retry.
    await tx.structuralOperation.delete({ where: { key: input.key } });
    return { replayed: null };
  }
  return { replayed: JSON.parse(existing.resultJson) as { slideIds: string[] } | { ok: true } };
}

/** Stores the operation result in the registry, in the same transaction as
 *  the writes. Only created slide ids are stored — never note contents. */
async function recordOperationResult(
  tx: Prisma.TransactionClient,
  key: string,
  result: { slideIds: string[] } | { ok: true },
): Promise<void> {
  await tx.structuralOperation.update({
    where: { key },
    data: { resultJson: JSON.stringify(result) },
  });
}

/** Re-reads the created rows for a replayed add/restore so the response
 *  carries the full current rows (notes included) without the registry
 *  ever storing them. */
async function replayedSlides(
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

/** Verifies the caller's structure token and increments it inside the same
 *  transaction as the structural operation. Throws CONFLICT when another tab
 *  changed the order, add or delete set meanwhile. */
async function claimStructureVersion(
  tx: Prisma.TransactionClient,
  deckId: string,
  ownerId: string,
  expected: number,
) {
  const result = await tx.deck.updateMany({
    where: { id: deckId, ownerId, structureVersion: expected },
    data: { structureVersion: { increment: 1 } },
  });
  if (!result.count) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "Slide structure modified in another tab",
    });
  }
}

export const decksRouter = router({
  // Ownership is checked in the delete statement. Session snapshots survive.
  delete: protectedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const result = await prisma.deck.deleteMany({
        where: { id: input.id, ownerId: ctx.user.id },
      });
      if (!result.count) throw new TRPCError({ code: "NOT_FOUND", message: "Deck not found" });
      return { id: input.id };
    }),

  list: protectedProcedure.query(async ({ ctx }) => {
    return prisma.deck.findMany({
      where: { ownerId: ctx.user.id },
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { slides: true } } },
    });
  }),

  create: protectedProcedure
    .input(z.object({ title: titleSchema }))
    .mutation(async ({ ctx, input }) => {
      return prisma.deck.create({
        data: { title: input.title, ownerId: ctx.user.id },
      });
    }),

  get: protectedProcedure.input(idSchema).query(async ({ ctx, input }) => {
    await ownedDeck(ctx.user.id, input.id);
    const deck = await prisma.deck.findUnique({
      where: { id: input.id },
      include: { slides: { orderBy: { position: "asc" } } },
    });
    if (!deck) throw new TRPCError({ code: "NOT_FOUND" });
    return {
      ...deck,
      slides: deck.slides.map((s) => ({ ...s, data: parseSlideData(s.data) })),
    };
  }),

  rename: protectedProcedure
    .input(idSchema.extend({ title: titleSchema, version: versionSchema }))
    .mutation(async ({ ctx, input }) => {
      await ownedDeck(ctx.user.id, input.id);
      try {
        // Atomic conditional write: the returned row is the one THIS write
        // produced (UPDATE ... RETURNING), never an independent re-read that
        // could pick up a version another tab wrote meanwhile.
        return await prisma.deck.update({
          where: { id: input.id, ownerId: ctx.user.id, version: input.version },
          data: { title: input.title, version: { increment: 1 } },
        });
      } catch (error) {
        conflictOnStaleWrite(error);
      }
    }),

  addSlide: protectedProcedure
    .input(
      idSchema.extend({
        type: z.enum(SLIDE_TYPES),
        structureVersion: versionSchema,
        // Idempotency key (spec commit 5): reused when the same send is
        // retried after a lost response.
        operationKey: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const deck = await ownedDeck(ctx.user.id, input.id);
      return prisma.$transaction(async (tx) => {
        const claim = await claimOperationKey(tx, {
          key: input.operationKey,
          deckId: deck.id,
          ownerId: ctx.user.id,
          kind: "add",
          payload: { type: input.type },
        });
        if (claim.replayed && "slideIds" in claim.replayed) {
          // Identical retry of an already-committed add: return the original
          // result (re-read rows; the registry never stores note contents).
          const rows = await replayedSlides(tx, deck.id, claim.replayed.slideIds);
          const first = rows[0];
          if (!first) throw new TRPCError({ code: "CONFLICT", message: "Replayed add is gone" });
          return first;
        }
        // Token verified and incremented in the same transaction as the
        // creation: two tabs cannot interleave adds silently.
        await claimStructureVersion(tx, deck.id, ctx.user.id, input.structureVersion);
        const count = await tx.slide.count({ where: { deckId: deck.id } });
        const timerSeconds = effectiveSlideTimer(input.type, null);
        const slide = await tx.slide.create({
          data: {
            deckId: deck.id,
            position: count,
            type: input.type,
            data: defaultSlideData(input.type),
            timerSeconds,
          },
        });
        // Every quiz-category slide (scored question type) automatically gets a
        // leaderboard slide right after it in the panel (the user can freely
        // delete it or add more).
        const createdIds = [slide.id];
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
        }
        await recordOperationResult(tx, input.operationKey, { slideIds: createdIds });
        return slide;
      });
    }),

  updateSlide: protectedProcedure
    .input(
      z.object({
        deckId: z.string().min(1),
        slideId: z.string().min(1),
        data: slideDataSchema,
        timerSeconds: slideTimerSchema.nullish(),
        version: versionSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const deck = await ownedDeck(ctx.user.id, input.deckId);
      const slide = await prisma.slide.findUnique({
        where: { id: input.slideId },
      });
      if (!slide || slide.deckId !== deck.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Slide not found" });
      }
      if (slide.type !== input.data.type) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Slide type cannot change",
        });
      }
      if (hasSlideTimer(slide.type) && input.timerSeconds == null) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "A slide duration is required" });
      }
      const timerSeconds = effectiveSlideTimer(slide.type, input.timerSeconds ?? null);
      try {
        // Atomic conditional write returning the row this write produced.
        return await prisma.slide.update({
          where: { id: slide.id, deckId: deck.id, version: input.version },
          data: {
            data: input.data,
            timerSeconds,
            version: { increment: 1 },
          },
        });
      } catch (error) {
        conflictOnStaleWrite(error);
      }
    }),

  /** Private speaker note of a deck slide. Owner-only, separate from
   *  updateSlide so a note mutation can never overwrite the question data
   *  (and inversely). Whitespace-only input erases the note (stored null). */
  updateSpeakerNote: protectedProcedure
    .input(
      z.object({
        deckId: z.string().min(1),
        slideId: z.string().min(1),
        note: speakerNoteSchema.nullable(),
        version: versionSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const deck = await ownedDeck(ctx.user.id, input.deckId);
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
    }),

  /** Restores a deleted slide with its full business content (data, duration,
   *  private note) at a given position — used by undo. The server verifies
   *  ownership and the structure token, and creates a NEW slide identity:
   *  callers map their logical identity to the returned id. SessionSlide
   *  copies of already-launched sessions are never touched. */
  restoreSlide: protectedProcedure
    .input(
      z.object({
        deckId: z.string().min(1),
        structureVersion: versionSchema,
        position: z.number().int().min(0),
        type: z.enum(SLIDE_TYPES),
        data: slideDataSchema,
        timerSeconds: slideTimerSchema.nullish(),
        speakerNotes: speakerNoteSchema.nullable(),
        // Stable media reference (V1 contract), preserved through
        // restorations. Never a URL, path or inline bytes.
        imageId: assetIdSchema.nullish(),
        operationKey: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const deck = await ownedDeck(ctx.user.id, input.deckId);
      if (input.data.type !== input.type) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Slide type cannot change" });
      }
      if (hasSlideTimer(input.type) && input.timerSeconds == null) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "A slide duration is required" });
      }
      return prisma.$transaction(async (tx) => {
        const claim = await claimOperationKey(tx, {
          key: input.operationKey,
          deckId: deck.id,
          ownerId: ctx.user.id,
          kind: "restore",
          payload: {
            position: input.position,
            type: input.type,
            data: input.data,
            timerSeconds: input.timerSeconds ?? null,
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
        await claimStructureVersion(tx, deck.id, ctx.user.id, input.structureVersion);
        const existing = await tx.slide.findMany({
          where: { deckId: deck.id },
          orderBy: { position: "asc" },
          select: { id: true },
        });
        const pos = Math.max(0, Math.min(input.position, existing.length));
        // Collision-safe two-phase repositioning around the restored slide.
        for (const [i, s] of existing.entries()) {
          await tx.slide.update({ where: { id: s.id }, data: { position: -(i + 1) } });
        }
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
        const order = [
          ...existing.slice(0, pos).map((s) => s.id),
          created.id,
          ...existing.slice(pos).map((s) => s.id),
        ];
        for (const [i, id] of order.entries()) {
          await tx.slide.update({ where: { id }, data: { position: i } });
        }
        await recordOperationResult(tx, input.operationKey, { slideIds: [created.id] });
        return tx.slide.findUniqueOrThrow({ where: { id: created.id } });
      });
    }),

  deleteSlide: protectedProcedure
    .input(
      z.object({
        deckId: z.string().min(1),
        slideId: z.string().min(1),
        structureVersion: versionSchema,
        operationKey: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const deck = await ownedDeck(ctx.user.id, input.deckId);
      await prisma.$transaction(async (tx) => {
        // The claim comes BEFORE the slide lookup: an identical retry of an
        // already-committed delete must replay even though the row is gone.
        const claim = await claimOperationKey(tx, {
          key: input.operationKey,
          deckId: deck.id,
          ownerId: ctx.user.id,
          kind: "delete",
          payload: { slideId: input.slideId },
        });
        if (claim.replayed) return; // identical retry: the delete already happened
        const slide = await tx.slide.findUnique({
          where: { id: input.slideId },
        });
        if (!slide || slide.deckId !== deck.id) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Slide not found" });
        }
        await claimStructureVersion(tx, deck.id, ctx.user.id, input.structureVersion);
        const remaining = await tx.slide.findMany({
          where: { deckId: deck.id, id: { not: slide.id } },
          orderBy: { position: "asc" },
        });
        await tx.slide.delete({ where: { id: slide.id } });
        // Collision-safe two-phase repositioning inside the same transaction.
        for (const [i, s] of remaining.entries()) {
          await tx.slide.update({ where: { id: s.id }, data: { position: -(i + 1) } });
        }
        for (const [i, s] of remaining.entries()) {
          await tx.slide.update({ where: { id: s.id }, data: { position: i } });
        }
        await recordOperationResult(tx, input.operationKey, { ok: true });
      });
      return { ok: true as const };
    }),

  moveSlide: protectedProcedure
    .input(
      z.object({
        deckId: z.string().min(1),
        slideId: z.string().min(1),
        toIndex: z.number().int().min(0),
        structureVersion: versionSchema,
        operationKey: z.string().min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const deck = await ownedDeck(ctx.user.id, input.deckId);
      await prisma.$transaction(async (tx) => {
        const claim = await claimOperationKey(tx, {
          key: input.operationKey,
          deckId: deck.id,
          ownerId: ctx.user.id,
          kind: "move",
          payload: { slideId: input.slideId, toIndex: input.toIndex },
        });
        if (claim.replayed) return; // identical retry: the move already happened
        await claimStructureVersion(tx, deck.id, ctx.user.id, input.structureVersion);
        const slides = await tx.slide.findMany({
          where: { deckId: deck.id },
          orderBy: { position: "asc" },
        });
        const from = slides.findIndex((s) => s.id === input.slideId);
        if (from === -1) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Slide not found" });
        }
        const to = Math.max(0, Math.min(slides.length - 1, input.toIndex));
        if (from !== to) {
          const reordered = [...slides];
          const [moved] = reordered.splice(from, 1);
          if (!moved) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
          reordered.splice(to, 0, moved);
          for (const [i, s] of reordered.entries()) {
            await tx.slide.update({ where: { id: s.id }, data: { position: -(i + 1) } });
          }
          for (const [i, s] of reordered.entries()) {
            await tx.slide.update({ where: { id: s.id }, data: { position: i } });
          }
        }
        await recordOperationResult(tx, input.operationKey, { ok: true });
      });
      return { ok: true as const };
    }),
});
