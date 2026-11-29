import { computeQuizScore } from "./scoring";
import { aggregateQuiz, type QuizAggregate, type QuizSlideData } from "./slides";

// Server-side reveal computation for quiz slides (ADR 0004): scoring and
// aggregation are pure functions here, executed by the server at reveal time.

export interface QuizAnswerRecord {
  participantId: string;
  optionIndex: number;
  receivedAt: number;
}

export interface QuizReveal {
  aggregate: QuizAggregate;
  /** points per participant, denormalized onto Answer.points by the server */
  points: Record<string, number>;
}

export function computeQuizReveal(args: {
  answers: QuizAnswerRecord[];
  data: QuizSlideData;
  slideShownAt: number;
  timerSeconds: number | null;
}): QuizReveal {
  const points: Record<string, number> = {};
  for (const a of args.answers) {
    points[a.participantId] = computeQuizScore({
      isCorrect: a.optionIndex === args.data.correctIndex,
      answeredAt: a.receivedAt,
      slideShownAt: args.slideShownAt,
      timerSeconds: args.timerSeconds,
    });
  }
  const aggregate = aggregateQuiz(
    args.answers.map((a) => ({ optionIndex: a.optionIndex })),
    args.data,
  );
  return { aggregate, points };
}
