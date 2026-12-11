import { randomInt } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { buildSessionCsv, parseSlideData, pinPayloadSchema } from "@slide-solution/shared";
import { prisma } from "../db";
import { getRateLimiter, RATE_LIMITS } from "../rate-limit";
import { protectedProcedure, publicProcedure, router } from "../trpc";

export const sessionsRouter = router({
  /**
   * Public existence check for the player join screen: arriving at
   * /play?pin=… with an unknown PIN shows "session not found" immediately
   * (the join ack already reveals the same information). Rate-limited with
   * the join budgets (per PIN + global) so it cannot serve as a
   * PIN-enumeration oracle. Returns the status of the most recent session
   * with this PIN; NOT_FOUND when no session ever used it.
   */
  check: publicProcedure
    .input(pinPayloadSchema)
    .query(async ({ input }) => {
      const limiter = await getRateLimiter();
      const perPin = await limiter.check("join", input.pin, RATE_LIMITS.join.limit, RATE_LIMITS.join.windowMs);
      const global = await limiter.check("joinGlobal", "global", RATE_LIMITS.joinGlobal.limit, RATE_LIMITS.joinGlobal.windowMs);
      if (!perPin.allowed || !global.allowed) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many attempts, try again later" });
      }
      const session = await prisma.gameSession.findFirst({
        where: { pin: input.pin },
        orderBy: { id: "desc" },
        select: { status: true },
      });
      if (!session) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
      }
      return { status: session.status };
    }),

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
        data: { deckId: deck.id, pin },
      });
      return { sessionId: session.id, pin: session.pin };
    }),

  /** Host view of a session: session row + deck + typed slides. Owner only. */
  getByPin: protectedProcedure
    .input(pinPayloadSchema)
    .query(async ({ ctx, input }) => {
      // Several ended sessions may share a PIN; the host view targets the
      // most recent one (the open session while it runs).
      const session = await prisma.gameSession.findFirst({
        where: { pin: input.pin },
        orderBy: { id: "desc" },
        include: { deck: { include: { slides: { orderBy: { position: "asc" } } } } },
      });
      if (!session || session.deck.ownerId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
      }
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
          id: session.deck.id,
          title: session.deck.title,
          slides: session.deck.slides.map((s) => ({
            ...s,
            data: parseSlideData(s.data),
          })),
        },
      };
    }),

  /** CSV export of a session (participants + answers). Owner only. */
  exportCsv: protectedProcedure
    .input(pinPayloadSchema)
    .query(async ({ ctx, input }) => {
      const session = await prisma.gameSession.findFirst({
        where: { pin: input.pin },
        orderBy: { id: "desc" },
        include: {
          deck: { include: { slides: { orderBy: { position: "asc" } } } },
          participants: { include: { answers: true } },
        },
      });
      if (!session || session.deck.ownerId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Session not found" });
      }
      const csv = buildSessionCsv({
        pin: session.pin,
        deckTitle: session.deck.title,
        exportedAt: new Date().toISOString(),
        slides: session.deck.slides.map((s) => ({
          id: s.id,
          position: s.position,
          title: parseSlideData(s.data).title,
          type: s.type,
        })),
        participants: session.participants.map((p) => ({
          displayName: p.displayName,
          score: p.score,
          joinedAt: p.joinedAt.toISOString(),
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
});
