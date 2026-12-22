import { computeQuizScore } from "./scoring";
import {
  aggregatePickAnswer,
  correctIndexesOf,
  selectedIndexesOf,
  type PickAnswerAggregate,
  type PickAnswerSlideData,
} from "./slides";

// Server-side reveal computation for quiz slides (ADR 0004): scoring and
// aggregation are pure functions here, executed by the server at reveal time.
// Multi-correct (lot 12) uses STRICT scoring: the selected set must equal the
// correct set exactly — all correct options chosen AND no wrong option — a
// partial or excessive answer scores 0. Legacy single payloads (optionIndex)
// are normalized through selectedIndexesOf, so old answers score as before.

export interface PickAnswerAnswerRecord {
  participantId: string;
  /** Legacy single selection; see selectedIndexesOf(). */
  optionIndex?: number;
  /** Multi-selection chosen by the player. */
  optionIndexes?: number[];
  receivedAt: number;
}

export interface PickAnswerReveal {
  aggregate: PickAnswerAggregate;
  /** points per participant, denormalized onto Answer.points by the server */
  points: Record<string, number>;
}

/** Exact set equality (order-insensitive, deduplicated). */
function sameIndexSet(a: number[], b: number[]): boolean {
  const uniqueA = [...new Set(a)];
  const setB = new Set(b);
  return uniqueA.length === setB.size && uniqueA.every((x) => setB.has(x));
}

export function computePickAnswerReveal(args: {
  answers: PickAnswerAnswerRecord[];
  data: PickAnswerSlideData;
  slideShownAt: number;
  timerSeconds: number | null;
}): PickAnswerReveal {
  const correct = correctIndexesOf(args.data);
  const points: Record<string, number> = {};
  for (const a of args.answers) {
    points[a.participantId] = computeQuizScore({
      isCorrect: sameIndexSet(selectedIndexesOf(a), correct),
      answeredAt: a.receivedAt,
      slideShownAt: args.slideShownAt,
      timerSeconds: args.timerSeconds,
    });
  }
  const aggregate = aggregatePickAnswer(
    args.answers.map((a) => ({
      optionIndex: a.optionIndex,
      optionIndexes: a.optionIndexes,
    })),
    args.data,
  );
  return { aggregate, points };
}
