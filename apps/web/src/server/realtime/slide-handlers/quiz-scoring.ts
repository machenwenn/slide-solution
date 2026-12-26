import { computeQuizScore } from "@slide-solution/shared";
import type { AnswerRecord } from "./types";

export interface QuizQuestionContext {
  slideShownAt: number | null;
  timerSeconds: number | null;
}

export class ScoreTimingError extends Error {
  constructor() {
    super("SCORING_TIME_ORIGIN_UNKNOWN");
    this.name = "ScoreTimingError";
  }
}

function assertTimeOrigin(question: QuizQuestionContext): void {
  if (question.timerSeconds !== null && question.timerSeconds > 0 && question.slideShownAt === null) {
    throw new ScoreTimingError();
  }
}

export function createQuizScorer(
  question: QuizQuestionContext,
  isCorrect: (answer: AnswerRecord) => boolean,
): (answer: AnswerRecord) => number {
  const frozen = Object.freeze({ ...question });
  assertTimeOrigin(frozen);
  return (answer) => {
    return computeQuizScore({
      isCorrect: isCorrect(answer),
      answeredAt: answer.receivedAt,
      slideShownAt: frozen.slideShownAt ?? 0,
      timerSeconds: frozen.timerSeconds,
    });
  };
}
