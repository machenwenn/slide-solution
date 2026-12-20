import {
  computeQuizScore,
  type ResultsPayload,
  type SlideAggregate,
} from "@slide-solution/shared";

import { prisma } from "../../db";

import type { AnswerRecord, ResultsContext } from "./types";

// Shared reveal computation for the scored question slide types (true/false,
// short answer, correct order): same rule as quiz — correctness + speed bonus,
// computed server-side only at reveal time (ADR 0004); the pure formula lives in
// packages/shared (computeQuizScore). `isCorrect` maps one answer record to
// correctness; `aggregate` is the type's own pure reducer.

export async function buildScoredQuestionResults(
  ctx: ResultsContext,
  isCorrect: (answer: AnswerRecord) => boolean,
  aggregate: SlideAggregate,
): Promise<ResultsPayload> {
  const { room, slide, answers, shownAt } = ctx;
  const points: Record<string, number> = {};
  for (const a of answers) {
    points[a.participantId] = computeQuizScore({
      isCorrect: isCorrect(a),
      answeredAt: a.receivedAt,
      // For a leaving slide (reveal on advance) the engine passes the shownAt
      // captured before the slide change.
      slideShownAt: shownAt ?? room.slideShownAt ?? Date.now(),
      timerSeconds: slide.timerSeconds,
    });
  }
  await prisma.$transaction([
    ...answers.map((a) =>
      prisma.answer.update({
        where: {
          participantId_slideId: { participantId: a.participantId, slideId: slide.id },
        },
        data: { points: points[a.participantId] ?? 0 },
      }),
    ),
    ...Object.entries(points).map(([participantId, pts]) =>
      prisma.participant.update({
        where: { id: participantId },
        data: { score: { increment: pts } },
      }),
    ),
  ]);
  for (const [participantId, pts] of Object.entries(points)) {
    const p = room.participants.get(participantId);
    if (p) p.score += pts;
  }
  return { slideId: slide.id, aggregate };
}
