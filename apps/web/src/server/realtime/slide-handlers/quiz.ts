import { Prisma } from "@prisma/client";
import {
  computeQuizReveal,
  type QuizPlayerPayload,
  type QuizSlideData,
} from "@slide-solution/shared";
import { prisma } from "../../db";
import type { SlideHandler } from "./types";

// Quiz: the only scored slide type. Scoring happens here, server-side, at
// reveal time (ADR 0004); the pure formula lives in packages/shared.

export const quizHandler: SlideHandler = {
  async buildResults({ room, slide, answers, shownAt }) {
    const data = slide.data as QuizSlideData;
    const records = answers.map((a) => ({
      participantId: a.participantId,
      optionIndex: (a.payload as QuizPlayerPayload).optionIndex,
      receivedAt: a.receivedAt,
    }));
    const reveal = computeQuizReveal({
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
