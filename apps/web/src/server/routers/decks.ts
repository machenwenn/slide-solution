import { TRPCError } from "@trpc/server";
import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  assetIdSchema,
  contentMediaConcordanceError,
  effectiveSlideTimer,
  hasSlideTimer,
  normalizeSpeakerNote,
  opaqueIdSchema,
  operationKeySchema,
  PRESENTATION_SLIDES_MAX,
  SLIDE_TYPES,
  deckTitleSchema,
  isQuizCategory,
  parseSlideData,
  slideDataSchema,
  slideTimerSchema,
  speakerNoteSchema,
  type SlideData,
  type SlideDefaultDataOptions,
  type SlideTypeName,
} from "@slide-solution/shared";
import { CONTENT_COMPOSITION_LAYOUTS, getSlideDefinition } from "@slide-solution/shared/authoring";
import { stableStringify } from "../../lib/deck-draft-store";
import { prisma } from "../db";
import {
  insertSlideGroupOrder,
  insertSlideOrder,
  moveSlideOrder,
  removeSlideOrder,
} from "../deck-order";
import { persistSlideOrder } from "../deck-order-persistence";
import {
  assertGraphicDataWritable,
  assertGraphicTransitionWritable,
  contentWritesEnabled,
  mediaWritesEnabled,
} from "../graphic-writes";
import {
  slideMediaAssetIds,
  syncSlideMediaReferences,
} from "../graphic-media";
import { getMediaConfig } from "../media/config";
import { getMediaLibraryCapabilities } from "../media/library/capabilities";
import { getOwnedMediaDescriptors, MediaServiceError } from "../media/lifecycle";
import { protectedProcedure, router } from "../trpc";

const idSchema = z.object({ id: opaqueIdSchema });
const positionSchema = z.number().int().min(0).max(PRESENTATION_SLIDES_MAX - 1);
// Title bounds come from packages/shared (deckTitleSchema) so the editor UI
// and this API enforce the same rule.
const titleSchema = deckTitleSchema;
// Expected entity version for optimistic concurrency. A mutation whose
// version no longer matches is rejected with CONFLICT, never applied
// last-write-win.
const versionSchema = z.number().int().min(0);

// Default authoring data comes from the slide type's own definition
// (SlideTypeDefinition.defaultData); no per-type switch here.
function defaultSlideData(type: SlideTypeName, options?: SlideDefaultDataOptions): SlideData {
  const def = getSlideDefinition(type);
  if (!def) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Unknown slide type: ${type}` });
  }
  return def.defaultData(options);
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

/** Retention of idempotency registry rows: 24 hours,
 *  purged opportunistically on the next structural operation. */
const OPERATION_RETENTION_MS = 24 * 60 * 60 * 1000;

/** Canonical payload hash for the idempotency registry: the mutation input
 *  without its operation key. Only the HASH is stored — private speaker
 *  notes are never copied into the registry. */
function payloadHash(input: unknown): string {
  return createHash("sha256").update(stableStringify(input)).digest("hex");
}

/**
 * Claims an operation key inside the caller's transaction.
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
    // The owning transaction rolled back: the key is free to retry.
    await tx.structuralOperation.delete({ where: { key: input.key } });
    return { replayed: null };
  }
  return {
    replayed: JSON.parse(existing.resultJson) as
      | { slideIds: string[]; structureVersion: number }
      | { ok: true },
  };
}

/** Stores the operation result in the registry, in the same transaction as
 *  the writes. Only created slide ids are stored — never note contents. */
async function recordOperationResult(
  tx: Prisma.TransactionClient,
  key: string,
  result: { slideIds: string[]; structureVersion: number } | { ok: true },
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

/** Locks the deck row, re-reads ownership and the caller's structure token,
 *  then increments the token inside the same transaction as the operation.
 *  Throws CONFLICT when another tab changed the structure meanwhile. */
async function claimStructureVersion(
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

async function assertMediaRightsForSlides(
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

async function assertMediaRights(
  tx: Prisma.TransactionClient,
  ownerId: string,
  data: SlideData,
  imageId: string | null,
): Promise<void> {
  return assertMediaRightsForSlides(tx, ownerId, [{ data, imageId }]);
}

function assertMediaConcordance(data: SlideData, imageId: string | null): void {
  if (data.type !== "content") return;
  const error = contentMediaConcordanceError(data, imageId);
  if (error) throw new TRPCError({ code: "BAD_REQUEST", message: error });
}

export const decksRouter = router({
  // Ownership is checked in the delete statement. Session snapshots survive.
  delete: protectedProcedure
    .input(idSchema)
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
      contentWritesEnabled: contentWritesEnabled(),
      mediaWritesEnabled: mediaWritesEnabled(),
      mediaCapabilities: getMediaLibraryCapabilities(getMediaConfig()),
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
        data: slideDataSchema.optional(),
        contentLayout: z.enum(CONTENT_COMPOSITION_LAYOUTS).optional(),
        imageId: assetIdSchema.nullish(),
        structureVersion: versionSchema,
        // Idempotency key: reused when the same send is
        // retried after a lost response.
        operationKey: operationKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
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
      const deck = await ownedDeck(ctx.user.id, input.id);
      return prisma.$transaction(async (tx) => {
        const claim = await claimOperationKey(tx, {
          key: input.operationKey,
          deckId: deck.id,
          ownerId: ctx.user.id,
          kind: "add",
          payload: {
            type: input.type,
            data: input.data,
            contentLayout: input.contentLayout,
            imageId: input.imageId,
          },
        });
        if (claim.replayed && "slideIds" in claim.replayed) {
          // Identical retry of an already-committed add: return the original
          // COMPLETE result (re-read rows; the registry never stores note
          // contents).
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
        // Token verified and incremented in the same transaction as the
        // creation: two tabs cannot interleave adds silently.
        const newVersion = await claimStructureVersion(
          tx,
          deck.id,
          ctx.user.id,
          input.structureVersion,
        );
        const count = await tx.slide.count({ where: { deckId: deck.id } });
        const timerSeconds = effectiveSlideTimer(input.type, null);
        await assertMediaRights(tx, ctx.user.id, initialData, input.imageId ?? null);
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
        // Every quiz-category slide (scored question type) automatically gets a
        // leaderboard slide right after it in the panel (the user can freely
        // delete it or add more).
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
        // The COMPLETE creation result: the main slide keeps
        // its top-level fields (existing callers keep working), plus every
        // really created id, their order and content, and the confirmed
        // structure version — one user action, one business transaction.
        return {
          ...slide,
          createdSlideIds: createdIds,
          createdSlides,
          structureVersion: newVersion,
        };
      });
    }),

  updateSlide: protectedProcedure
    .input(
      z.object({
        deckId: opaqueIdSchema,
        slideId: opaqueIdSchema,
        data: slideDataSchema,
        timerSeconds: slideTimerSchema.nullish(),
        imageId: assetIdSchema.nullish(),
        graphicConversionUndo: z.boolean().optional(),
        version: versionSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const deck = await ownedDeck(ctx.user.id, input.deckId);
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
          undefined,
          input.graphicConversionUndo === true,
          undefined,
          { slideId: slide.id, imageId: slide.imageId },
        );
        const imageId = input.imageId === undefined ? slide.imageId : input.imageId;
        assertMediaConcordance(input.data, imageId);
        await assertMediaRights(tx, ctx.user.id, input.data, imageId);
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
    }),

  /** Private speaker note of a deck slide. Owner-only, separate from
   *  updateSlide so a note mutation can never overwrite the question data
   *  (and inversely). Whitespace-only input erases the note (stored null). */
  updateSpeakerNote: protectedProcedure
    .input(
      z.object({
        deckId: opaqueIdSchema,
        slideId: opaqueIdSchema,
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
        deckId: opaqueIdSchema,
        structureVersion: versionSchema,
        position: positionSchema,
        type: z.enum(SLIDE_TYPES),
        data: slideDataSchema,
        timerSeconds: slideTimerSchema.nullish(),
        speakerNotes: speakerNoteSchema.nullable(),
        // Stable media reference (V1 contract), preserved through
        // restorations. Never a URL, path or inline bytes.
        imageId: assetIdSchema.nullish(),
        operationKey: operationKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const deck = await ownedDeck(ctx.user.id, input.deckId);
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
          ownerId: ctx.user.id,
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
          ctx.user.id,
          input.structureVersion,
        );
        await assertMediaRights(tx, ctx.user.id, input.data, input.imageId ?? null);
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
    }),

  /** Group delete: undo of an add removes EXACTLY the objects
   *  that action created — one business transaction, one structure version
   *  increment, all-or-nothing. A missing element (e.g. the auto-leaderboard
   *  already deleted elsewhere) refuses the WHOLE operation: no partial
   *  state is ever published. */
  deleteSlides: protectedProcedure
    .input(
      z.object({
        deckId: opaqueIdSchema,
        slideIds: z.array(opaqueIdSchema).min(1).max(PRESENTATION_SLIDES_MAX),
        structureVersion: versionSchema,
        operationKey: operationKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const deck = await ownedDeck(ctx.user.id, input.deckId);
      // Canonical payload: the sorted unique id set (the order of the ids does
      // not change the effect).
      const slideIds = [...new Set(input.slideIds)].sort();
      await prisma.$transaction(async (tx) => {
        const claim = await claimOperationKey(tx, {
          key: input.operationKey,
          deckId: deck.id,
          ownerId: ctx.user.id,
          kind: "deleteSlides",
          payload: { slideIds },
        });
        if (claim.replayed) return; // identical retry: the group delete already happened
        await claimStructureVersion(tx, deck.id, ctx.user.id, input.structureVersion);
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
    }),

  /** Group restore: redo of an add re-creates the created
   *  objects TOGETHER, once, at their expected positions — one business
   *  transaction, one structure version increment, all-or-nothing. NO
   *  automatic leaderboard insertion happens during a restoration: the group
   *  members are exactly the ones the creation history recorded, never
   *  identified by proximity or type alone. */
  restoreSlides: protectedProcedure
    .input(
      z.object({
        deckId: opaqueIdSchema,
        structureVersion: versionSchema,
        operationKey: operationKeySchema,
        slides: z
          .array(
            z.object({
              position: positionSchema,
              type: z.enum(SLIDE_TYPES),
              data: slideDataSchema,
              timerSeconds: slideTimerSchema.nullish(),
              speakerNotes: speakerNoteSchema.nullable(),
              imageId: assetIdSchema.nullish(),
            }),
          )
          .min(1)
          .max(PRESENTATION_SLIDES_MAX),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const deck = await ownedDeck(ctx.user.id, input.deckId);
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
          ownerId: ctx.user.id,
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
          ctx.user.id,
          input.structureVersion,
        );
        await assertMediaRightsForSlides(
          tx,
          ctx.user.id,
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
    }),

  deleteSlide: protectedProcedure
    .input(
      z.object({
        deckId: opaqueIdSchema,
        slideId: opaqueIdSchema,
        structureVersion: versionSchema,
        operationKey: operationKeySchema,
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
        await claimStructureVersion(tx, deck.id, ctx.user.id, input.structureVersion);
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
    }),

  moveSlide: protectedProcedure
    .input(
      z.object({
        deckId: opaqueIdSchema,
        slideId: opaqueIdSchema,
        toIndex: positionSchema,
        structureVersion: versionSchema,
        operationKey: operationKeySchema,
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
    }),
});
