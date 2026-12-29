import { randomInt } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  buildSessionCsv,
  opaqueIdSchema,
  parseSlideData,
  PRESENTATION_SLIDES_MAX,
} from "@slide-solution/shared";
import { parseHistoricalSlideRow } from "../../lib/document-v1-adapter";
import { prisma } from "../db";
import {
  readSessionSlideMediaReferences,
  readSlideMediaReferences,
  sameSlideMediaReferences,
  slideMediaAssetIds,
  slideMediaReferences,
} from "../graphic-media";
import { assertGraphicLaunchReady } from "../graphic-writes";
import { getOwnedMediaDescriptors, MediaServiceError } from "../media/lifecycle";
import { protectedProcedure, router } from "../trpc";

const sessionIdInput = z.object({ sessionId: opaqueIdSchema });

async function ownedSessionById(userId: string, sessionId: string) {
  const session = await prisma.gameSession.findFirst({
    where: { id: sessionId, hostId: userId },
  });
  if (!session) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
  }
  return session;
}

export const sessionsRouter = router({
  /** Creates a lobby session for one of the caller's decks and returns its PIN.
   *  The caller sends the versions it just flushed; the server verifies them
   *  under row locks in the SAME transaction as the insert, so another tab
   *  cannot slip a write between the flush and the frozen SessionSlide
   *  snapshot (copied by the capture_session_slides trigger). A stale version
   *  is refused with CONFLICT rather than launching unexpected content. */
  create: protectedProcedure
    .input(
      z.object({
        deckId: opaqueIdSchema,
        deckVersion: z.number().int().min(0),
        structureVersion: z.number().int().min(0),
        slideVersions: z.record(opaqueIdSchema, z.number().int().min(0)),
        startSlideId: opaqueIdSchema.optional(),
      }).refine(
        (input) => Object.keys(input.slideVersions).length <= PRESENTATION_SLIDES_MAX,
        { error: `Presentation exceeds ${PRESENTATION_SLIDES_MAX} slides` },
      ),
    )
    .mutation(async ({ ctx, input }) => {
      const transactionStarted = process.env.MEDIA_BENCH_TRANSACTION_LOG === "1" ? performance.now() : null;
      const result = await prisma.$transaction(async (tx) => {
        // Lock the deck row and verify both tokens.
        const decks = await tx.$queryRaw<{ version: number; structureVersion: number }[]>`
          SELECT version, "structureVersion" FROM "Deck"
          WHERE id = ${input.deckId} AND "ownerId" = ${ctx.user.id}
          FOR UPDATE`;
        const deck = decks[0];
        if (!deck) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Deck not found" });
        }
        if (deck.version !== input.deckVersion || deck.structureVersion !== input.structureVersion) {
          throw new TRPCError({ code: "CONFLICT", message: "Deck modified in another tab" });
        }
        // Lock the slide rows and verify every expected version: these exact
        // rows are copied into the frozen snapshot by the insert trigger.
        const slides = await tx.$queryRaw<{ id: string; version: number; data: unknown; imageId: string | null }[]>`
          SELECT id, version, data, "imageId" FROM "Slide" WHERE "deckId" = ${input.deckId}
          ORDER BY position FOR UPDATE`;
        if (slides.length === 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Deck has no slides yet",
          });
        }
        const expected = input.slideVersions;
        const coherent =
          slides.length === Object.keys(expected).length &&
          slides.every((s) => expected[s.id] === s.version);
        if (!coherent) {
          throw new TRPCError({ code: "CONFLICT", message: "Slides modified in another tab" });
        }
        if (input.startSlideId && !slides.some((slide) => slide.id === input.startSlideId)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "START_SLIDE_NOT_FOUND" });
        }
        const parsedSlides = slides.map((slide) => ({
          ...slide,
          data: parseSlideData(slide.data),
        }));
        for (const slide of parsedSlides) {
          assertGraphicLaunchReady(slide.data, slide.imageId);
        }
        const sourceReferences = await readSlideMediaReferences(
          tx,
          parsedSlides.map((slide) => slide.id),
        );
        if (parsedSlides.some((slide) => !sameSlideMediaReferences(
          slideMediaReferences(slide.data),
          sourceReferences.get(slide.id) ?? [],
        ))) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "MEDIA_LAUNCH_UNAVAILABLE" });
        }
        const imageIds = [...new Set(parsedSlides.flatMap((slide) =>
          slideMediaAssetIds(slide.data, slide.imageId)))];
        try {
          await getOwnedMediaDescriptors(tx, ctx.user.id, imageIds, { lock: "key-share" });
        } catch (error) {
          if (error instanceof MediaServiceError) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "MEDIA_LAUNCH_UNAVAILABLE" });
          }
          throw error;
        }
        let pin = "";
        for (let attempt = 0; attempt < 20; attempt++) {
          pin = randomInt(0, 1_000_000).toString().padStart(6, "0");
          // PINs are unique only among OPEN sessions (partial unique index), so
          // a PIN used by an ended session is free to reuse.
          const existing = await tx.gameSession.findFirst({
            where: { pin, status: { not: "ended" } },
            select: { id: true },
          });
          if (!existing) break;
          if (attempt === 19) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "Could not allocate a session PIN",
            });
          }
        }
        // Only the DB row is created here; the realtime process materializes
        // the in-memory room lazily on first socket hello (single module graph).
        const session = await tx.gameSession.create({
          data: {
            deckId: input.deckId,
            hostId: ctx.user.id,
            pin,
            startSlideId: input.startSlideId ?? null,
          },
        });
        const captured = await tx.sessionSlide.findMany({
          where: { sessionId: session.id },
          select: { id: true, imageId: true, mediaId: true, data: true },
        });
        const capturedReferences = await readSessionSlideMediaReferences(tx, session.id);
        const sourceById = new Map(parsedSlides.map((slide) => [slide.id, slide]));
        if (
          captured.length !== parsedSlides.length ||
          captured.some((slide) => {
            const source = sourceById.get(slide.id);
            if (!source || slide.imageId !== slide.mediaId || slide.imageId !== source.imageId) {
              return true;
            }
            const expected = slideMediaReferences(parseSlideData(slide.data));
            const actual = capturedReferences.get(slide.id) ?? [];
            return !sameSlideMediaReferences(expected, actual) ||
              !sameSlideMediaReferences(slideMediaReferences(source.data), actual);
          })
        ) {
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "MEDIA_SNAPSHOT_INCOMPLETE" });
        }
        return {
          sessionId: session.id,
          pin: session.pin,
          startSlideId: session.startSlideId,
        };
      });
      if (transactionStarted !== null) {
        console.info(`BENCH_TRANSACTION ${JSON.stringify({
          deckId: input.deckId,
          transactionMs: performance.now() - transactionStarted,
        })}`);
      }
      return result;
    }),

  /** Host view of a session: session row + deck + typed slides. Session host only.
   *  Slide selection is explicit: speaker notes are NOT part of this payload
   *  (they are read separately through getSpeakerNote). */
  getById: protectedProcedure
    .input(sessionIdInput)
    .query(async ({ ctx, input }) => {
      const session = await ownedSessionById(ctx.user.id, input.sessionId);
      const rows = await prisma.sessionSlide.findMany({
        where: { sessionId: session.id },
        orderBy: { position: "asc" },
        select: {
          id: true,
          position: true,
          type: true,
          data: true,
          timerSeconds: true,
          imageId: true,
        },
      });
      // The frozen snapshot is read through the V1 contract: every row is
      // validated as a historical slide (recognized format, type concordance)
      // before it is returned. The frozen copies themselves are never
      // modified. Speaker notes stay out of this payload (getSpeakerNote).
      const slides = rows.map((row) => ({
        ...row,
        data: parseHistoricalSlideRow({
          id: row.id,
          position: row.position,
          type: row.type,
          data: row.data,
          timerSeconds: row.timerSeconds,
          imageId: row.imageId,
        }).data,
      }));
      return {
        session: {
          id: session.id,
          pin: session.pin,
          status: session.status,
          phase: session.phase,
          currentSlideIndex: session.currentSlideIndex,
          startSlideId: session.startSlideId,
          navigationRevision: session.navigationRevision,
          startedAt: session.startedAt,
          endedAt: session.endedAt,
        },
        deck: {
          id: session.deckId,
          title: session.deckTitle,
          slides,
        },
      };
    }),

  /** Private speaker note of one frozen session slide. Authenticated host
   *  only: the PIN alone never authorizes access — the resolved session must
   *  belong to the caller, and the slide copy is looked up by the
   *  (sessionId, slideId) pair. The note never travels through socket
   *  broadcasts, public previews or exports. */
  getSpeakerNote: protectedProcedure
    .input(sessionIdInput.extend({ slideId: opaqueIdSchema }))
    .query(async ({ ctx, input }) => {
      const session = await ownedSessionById(ctx.user.id, input.sessionId);
      const slide = await prisma.sessionSlide.findUnique({
        where: { sessionId_id: { sessionId: session.id, id: input.slideId } },
        select: { id: true, speakerNotes: true },
      });
      if (!slide) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Slide not found" });
      }
      return { slideId: slide.id, speakerNotes: slide.speakerNotes };
    }),

  /** CSV export of a session (participants + answers). Session host only. */
  exportCsv: protectedProcedure
    .input(sessionIdInput)
    .query(async ({ ctx, input }) => {
      const session = await prisma.gameSession.findFirst({
        where: { id: input.sessionId, hostId: ctx.user.id },
        include: {
          slides: { orderBy: { position: "asc" } },
          participants: { include: { answers: true } },
        },
      });
      if (!session || session.hostId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
      }
      const csv = buildSessionCsv({
        sessionId: session.id,
        pin: session.pin,
        deckTitle: session.deckTitle,
        exportedAt: new Date().toISOString(),
        slides: session.slides.map((s) => ({
          id: s.id,
          position: s.position,
          title: parseSlideData(s.data).title,
          type: s.type,
        })),
        participants: session.participants.map((p) => ({
          displayName: p.displayName,
          score: p.score,
          joinedAt: p.joinedAt.toISOString(),
          kickedAt: p.kickedAt?.toISOString() ?? null,
        })),
        answers: session.participants.flatMap((p) =>
          p.answers.map((a) => ({
            slideId: a.slideId,
            participantName: p.displayName,
            payloadJson: JSON.stringify(a.payload),
            points: a.points,
            receivedAt: a.receivedAt.toISOString(),
          })),
        ),
      });
      return { sessionId: session.id, pin: session.pin, csv };
    }),

  /** Session history of the logged-in host, for the /profile page:
   *  most recent first, with the participant count per session. */
  listMine: protectedProcedure.query(async ({ ctx }) => {
    const sessions = await prisma.gameSession.findMany({
      where: { hostId: ctx.user.id },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        pin: true,
        status: true,
        createdAt: true,
        startedAt: true,
        endedAt: true,
        _count: { select: { participants: true } },
      },
    });
    return {
      sessions: sessions.map((s) => ({
        id: s.id,
        pin: s.pin,
        status: s.status,
        createdAt: s.createdAt,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        participantCount: s._count.participants,
      })),
    };
  }),
});
