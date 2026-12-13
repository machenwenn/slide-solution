import {
  aggregateOpenText,
  highlightActionSchema,
  type OpenTextAnswerView,
  type OpenTextPlayerPayload,
} from "@slide-solution/shared";
import { prisma } from "../../db";
import type { SlideHandler } from "./types";

// Open text: live wall of answers; the host can highlight one of them
// (host action "highlight"), which is stored in the room slideState and
// re-emitted through the results payload.

export const openTextHandler: SlideHandler = {
  async buildResults({ room, slide, answers }) {
    // Scope the wall to THIS session: slides belong to a deck and are shared
    // by every session of that deck, so filtering by slideId alone would leak
    // answers from previous sessions on the same deck.
    const rows = await prisma.answer.findMany({
      where: {
        slideId: slide.id,
        participant: { sessionId: room.sessionId },
      },
      include: { participant: { select: { displayName: true } } },
      orderBy: { receivedAt: "desc" },
      take: 100,
    });
    const highlightedAnswerId =
      typeof room.slideState.highlightedAnswerId === "string"
        ? room.slideState.highlightedAnswerId
        : null;
    const wall: OpenTextAnswerView[] = rows.map((row) => ({
      id: row.id,
      displayName: row.participant.displayName,
      text: (row.payload as OpenTextPlayerPayload).text,
      receivedAt: row.receivedAt.getTime(),
      highlighted: highlightedAnswerId === row.id,
    }));
    return {
      slideId: slide.id,
      aggregate: aggregateOpenText(
        answers.map((a) => a.payload as OpenTextPlayerPayload),
      ),
      extras: { answers: wall },
    };
  },
  hostActions: {
    highlight: (payload) => {
      const parsed = highlightActionSchema.safeParse(payload);
      if (!parsed.success) return Promise.resolve({ ok: false, reason: "invalid" } as const);
      return Promise.resolve({
        ok: true,
        slideState: { highlightedAnswerId: parsed.data.answerId },
        refreshResults: true,
      } as const);
    },
  },
};
