import {
  computePickAnswerReveal,
  type PickAnswerPlayerPayload,
  type PickAnswerSlideData,
} from "@slide-solution/shared";
import { prisma } from "../../db";
import type { SlideHandler } from "./types";

// Quiz: the only scored slide type. Scoring happens here, server-side, at
// reveal time (ADR 0004); the pure formula lives in packages/shared.

export const pickAnswerHandler: SlideHandler = {
  async buildResults({ room, slide, answers, shownAt }) {
    const data = slide.data as PickAnswerSlideData;
    const records = answers.map((a) => {
      const p = a.payload as PickAnswerPlayerPayload;
      // Multi-correct payloads carry optionIndexes; legacy ones optionIndex.
      // Both flow through selectedIndexesOf() in the shared reveal computation.
      return {
        participantId: a.participantId,
        optionIndex: p.optionIndex,
        optionIndexes: p.optionIndexes,
        receivedAt: a.receivedAt,
      };
    });
    const reveal = computePickAnswerReveal({
      answers: records,
      data,
      // For a leaving slide (reveal on advance into an "answer" slide) the
      // engine passes the shownAt captured before the slide change.
      slideShownAt: shownAt ?? room.slideShownAt ?? Date.now(),
      timerSeconds: slide.timerSeconds,
    });
    await prisma.$transaction([
      ...records.map((r) =>
        prisma.answer.update({
          where: { participantId_slideId: { participantId: r.participantId, slideId: slide.id } },
          data: { points: reveal.points[r.participantId] ?? 0 },
        }),
      ),
      ...Object.entries(reveal.points).map(([participantId, pts]) =>
        prisma.participant.update({
          where: { id: participantId },
          data: { score: { increment: pts } },
        }),
      ),
    ]);
    for (const [participantId, pts] of Object.entries(reveal.points)) {
      const p = room.participants.get(participantId);
      if (p) p.score += pts;
    }
    return { slideId: slide.id, aggregate: reveal.aggregate };
  },
};
