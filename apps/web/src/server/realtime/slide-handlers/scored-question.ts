import type { ResultsPayload, SlideAggregate } from "@slide-solution/shared";
import { applyScoreValues, attributeQuizScores } from "./score-attribution";
import type { AnswerRecord, ResultsContext } from "./types";

export async function buildScoredQuestionResults(
  ctx: ResultsContext,
  isCorrect: (answer: AnswerRecord) => boolean,
  aggregate: SlideAggregate,
): Promise<ResultsPayload> {
  const scores = await attributeQuizScores(ctx, isCorrect);
  applyScoreValues(ctx.room, scores);
  return { slideId: ctx.slide.id, aggregate };
}
