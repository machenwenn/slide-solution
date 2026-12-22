import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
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
import { prisma } from "../db";
import { protectedProcedure, router } from "../trpc";

const idSchema = z.object({ id: z.string().min(1) });
// Title bounds come from packages/shared (deckTitleSchema) so the editor UI
// and this API enforce the same rule.
const titleSchema = deckTitleSchema;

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

/** Reassigns positions 0..n-1 in a collision-safe two-phase transaction. */
async function reposition(ordered: { id: string }[]) {
  await prisma.$transaction([
    ...ordered.map((s, i) =>
      prisma.slide.update({ where: { id: s.id }, data: { position: -(i + 1) } }),
    ),
    ...ordered.map((s, i) =>
      prisma.slide.update({ where: { id: s.id }, data: { position: i } }),
    ),
  ]);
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
    .input(idSchema.extend({ title: titleSchema }))
    .mutation(async ({ ctx, input }) => {
      await ownedDeck(ctx.user.id, input.id);
      return prisma.deck.update({
        where: { id: input.id },
        data: { title: input.title },
      });
    }),

  addSlide: protectedProcedure
    .input(idSchema.extend({ type: z.enum(SLIDE_TYPES) }))
    .mutation(async ({ ctx, input }) => {
      const deck = await ownedDeck(ctx.user.id, input.id);
      const count = await prisma.slide.count({ where: { deckId: deck.id } });
      const timerSeconds = effectiveSlideTimer(input.type, null);
      const slide = await prisma.slide.create({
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
      if (isQuizCategory(input.type)) {
        await prisma.slide.create({
          data: {
            deckId: deck.id,
            position: count + 1,
            type: "leaderboard",
            data: defaultSlideData("leaderboard"),
            timerSeconds: null,
          },
        });
      }
      return slide;
    }),

  updateSlide: protectedProcedure
    .input(
      z.object({
        deckId: z.string().min(1),
        slideId: z.string().min(1),
        data: slideDataSchema,
        timerSeconds: slideTimerSchema.nullish(),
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
      return prisma.slide.update({
        where: { id: slide.id },
        data: {
          data: input.data,
          timerSeconds,
        },
      });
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
      const updated = await prisma.slide.update({
        where: { id: slide.id },
        data: { speakerNotes: normalizeSpeakerNote(input.note) },
        select: { id: true, speakerNotes: true },
      });
      return updated;
    }),

  deleteSlide: protectedProcedure
    .input(z.object({ deckId: z.string().min(1), slideId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const deck = await ownedDeck(ctx.user.id, input.deckId);
      const slide = await prisma.slide.findUnique({
        where: { id: input.slideId },
      });
      if (!slide || slide.deckId !== deck.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Slide not found" });
      }
      const remaining = await prisma.slide.findMany({
        where: { deckId: deck.id, id: { not: slide.id } },
        orderBy: { position: "asc" },
      });
      await prisma.$transaction([
        prisma.slide.delete({ where: { id: slide.id } }),
        ...remaining.map((s, i) =>
          prisma.slide.update({
            where: { id: s.id },
            data: { position: -(i + 1) },
          }),
        ),
        ...remaining.map((s, i) =>
          prisma.slide.update({ where: { id: s.id }, data: { position: i } }),
        ),
      ]);
      return { ok: true as const };
    }),

  moveSlide: protectedProcedure
    .input(
      z.object({
        deckId: z.string().min(1),
        slideId: z.string().min(1),
        toIndex: z.number().int().min(0),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const deck = await ownedDeck(ctx.user.id, input.deckId);
      const slides = await prisma.slide.findMany({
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
        await reposition(reordered);
      }
      return { ok: true as const };
    }),
});
