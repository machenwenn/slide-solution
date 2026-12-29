import { z } from "zod";
import {
    assetIdSchema,
    opaqueIdSchema,
    operationKeySchema,
    PRESENTATION_SLIDES_MAX,
    SLIDE_TYPES,
    slideDataSchema,
    slideTimerSchema,
    speakerNoteSchema,
} from "@slide-solution/shared";
import { CONTENT_COMPOSITION_LAYOUTS } from "@slide-solution/shared/authoring";
import { protectedProcedure, router } from "../trpc";
import {
    createDeck,
    deleteDeck,
    getDeck,
    listDecks,
    renameDeck,
} from "../services/decks/deck-crud";
import {
    addSlide,
    restoreSlide,
    updateSlide,
    updateSpeakerNote,
} from "../services/decks/slide-content";
import {
    deleteSlide,
    deleteSlides,
    moveSlide,
    restoreSlides,
} from "../services/decks/slide-structure";
import {
    idSchema,
    positionSchema,
    titleSchema,
    versionSchema,
} from "../services/decks/shared";

export const decksRouter = router({
  // Ownership is checked in the delete statement. Session snapshots survive.
  delete: protectedProcedure
    .input(idSchema)
    .mutation(async ({ ctx, input }) => {
      return deleteDeck(ctx.user.id, input.id);
    }),

  list: protectedProcedure.query(async ({ ctx }) => {
    return listDecks(ctx.user.id);
  }),

  create: protectedProcedure
    .input(z.object({ title: titleSchema }))
    .mutation(async ({ ctx, input }) => {
      return createDeck(ctx.user.id, input.title);
    }),

  get: protectedProcedure.input(idSchema).query(async ({ ctx, input }) => {
    return getDeck(ctx.user.id, input.id);
  }),

  rename: protectedProcedure
    .input(idSchema.extend({ title: titleSchema, version: versionSchema }))
    .mutation(async ({ ctx, input }) => {
      return renameDeck(ctx.user.id, input.id, input.title, input.version);
    }),

  addSlide: protectedProcedure
    .input(
      idSchema.extend({
        type: z.enum(SLIDE_TYPES),
        data: slideDataSchema.optional(),
        contentLayout: z.enum(CONTENT_COMPOSITION_LAYOUTS).optional(),
        imageId: assetIdSchema.nullish(),
        structureVersion: versionSchema,
        operationKey: operationKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return addSlide(ctx.user.id, {
        deckId: input.id,
        type: input.type,
        data: input.data,
        contentLayout: input.contentLayout,
        imageId: input.imageId,
        structureVersion: input.structureVersion,
        operationKey: input.operationKey,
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
        version: versionSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return updateSlide(ctx.user.id, input);
    }),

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
      return updateSpeakerNote(ctx.user.id, input);
    }),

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
        imageId: assetIdSchema.nullish(),
        operationKey: operationKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return restoreSlide(ctx.user.id, input);
    }),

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
      return deleteSlides(ctx.user.id, input);
    }),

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
      return restoreSlides(ctx.user.id, input);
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
      return deleteSlide(ctx.user.id, input);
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
      return moveSlide(ctx.user.id, input);
    }),
});
