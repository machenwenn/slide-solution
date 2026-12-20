import { computeQuizScore } from "./scoring";
import { aggregatePickAnswer, type PickAnswerAggregate, type PickAnswerSlideData } from "./slides";

// Server-side reveal computation for quiz slides (ADR 0004): scoring and
// aggregation are pure functions here, executed by the server at reveal time.

export interface PickAnswerAnswerRecord {
  participantId: string;
  optionIndex: number;
  receivedAt: number;
}

export interface PickAnswerReveal {
  aggregate: PickAnswerAggregate;
  /** points per participant, denormalized onto Answer.points by the server */
  points: Record<string, number>;
}

export function computePickAnswerReveal(args: {
  answers: PickAnswerAnswerRecord[];
  data: PickAnswerSlideData;
  slideShownAt: number;
  timerSeconds: number | null;
}): PickAnswerReveal {
  const points: Record<string, number> = {};
  for (const a of args.answers) {
    points[a.participantId] = computeQuizScore({
      isCorrect: a.optionIndex === args.data.correctIndex,
      answeredAt: a.receivedAt,
      slideShownAt: args.slideShownAt,
      timerSeconds: args.timerSeconds,
    });
  }
  const aggregate = aggregatePickAnswer(
    args.answers.map((a) => ({ optionIndex: a.optionIndex })),
    args.data,
  );
  return { aggregate, points };
}
