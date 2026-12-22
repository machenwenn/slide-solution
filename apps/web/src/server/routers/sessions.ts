import { randomInt } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { buildSessionCsv, parseSlideData, pinPayloadSchema } from "@slide-solution/shared";
import { prisma } from "../db";
import { protectedProcedure, router } from "../trpc";

/** Resolves the session a host console is attached to: the most recent row
 *  for the PIN (several ended sessions may share one), host-only. */
async function ownedSessionByPin(userId: string, pin: string) {
  const session = await prisma.gameSession.findFirst({
    where: { pin },
    orderBy: { id: "desc" },
  });
  if (!session || session.hostId !== userId) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
  }
  return session;
}

export const sessionsRouter = router({
  /** Creates a lobby session for one of the caller's decks and returns its PIN. */
  create: protectedProcedure
    .input(z.object({ deckId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const deck = await prisma.deck.findUnique({
        where: { id: input.deckId },
        include: { slides: { orderBy: { position: "asc" } } },
      });
      if (!deck || deck.ownerId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Deck not found" });
      }
      if (deck.slides.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Deck has no slides yet",
        });
      }
      let pin = "";
      for (let attempt = 0; attempt < 20; attempt++) {
        pin = randomInt(0, 1_000_000).toString().padStart(6, "0");
        // PINs are unique only among OPEN sessions (partial unique index), so
        // a PIN used by an ended session is free to reuse.
        const existing = await prisma.gameSession.findFirst({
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
      const session = await prisma.gameSession.create({
        data: { deckId: deck.id, hostId: ctx.user.id, pin },
      });
      return { sessionId: session.id, pin: session.pin };
    }),

  /** Host view of a session: session row + deck + typed slides. Session host only.
   *  Slide selection is explicit: speaker notes are NOT part of this payload
   *  (they are read separately through getSpeakerNote). */
  getByPin: protectedProcedure
    .input(pinPayloadSchema)
    .query(async ({ ctx, input }) => {
      const session = await ownedSessionByPin(ctx.user.id, input.pin);
      const slides = await prisma.sessionSlide.findMany({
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
      return {
        session: {
          id: session.id,
          pin: session.pin,
          status: session.status,
          phase: session.phase,
          currentSlideIndex: session.currentSlideIndex,
          startedAt: session.startedAt,
          endedAt: session.endedAt,
        },
        deck: {
          id: session.deckId,
          title: session.deckTitle,
          slides: slides.map((s) => ({
            ...s,
            data: parseSlideData(s.data),
          })),
        },
      };
    }),

  /** Private speaker note of one frozen session slide. Authenticated host
   *  only: the PIN alone never authorizes access — the resolved session must
   *  belong to the caller, and the slide copy is looked up by the
   *  (sessionId, slideId) pair. The note never travels through socket
   *  broadcasts, public previews or exports. */
  getSpeakerNote: protectedProcedure
    .input(pinPayloadSchema.extend({ slideId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const session = await ownedSessionByPin(ctx.user.id, input.pin);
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
    .input(pinPayloadSchema)
    .query(async ({ ctx, input }) => {
      const session = await prisma.gameSession.findFirst({
        where: { pin: input.pin },
        orderBy: { id: "desc" },
        include: {
          slides: { orderBy: { position: "asc" } },
          participants: { include: { answers: true } },
        },
      });
      if (!session || session.hostId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
      }
      const csv = buildSessionCsv({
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
      return { pin: session.pin, csv };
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
