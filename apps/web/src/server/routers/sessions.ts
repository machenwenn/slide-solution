import { randomInt } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { parseSlideData, pinPayloadSchema } from "@slide-solution/shared";
import { prisma } from "../db";
import { protectedProcedure, router } from "../trpc";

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
        const existing = await prisma.gameSession.findUnique({
          where: { pin },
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
      const session = await prisma.gameSession.findUnique({
        where: { pin: input.pin },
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
});
