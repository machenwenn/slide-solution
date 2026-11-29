// Quiz scoring. Pure function, executed server-side only (ADR 0004);
// identical everywhere because it lives here. See docs/PRD.md §5.

export const QUIZ_BASE_POINTS = 500;
export const QUIZ_MAX_SPEED_BONUS = 500;

export interface QuizScoreInput {
  isCorrect: boolean;
  /** Server clock (ms epoch) when the answer was received. */
  answeredAt: number;
  /** Server clock (ms epoch) when the slide entered the "show" phase. */
  slideShownAt: number;
  /** Configured per-slide timer; null when the slide has no timer. */
  timerSeconds: number | null;
}

/**
 * Correct answer: 500 base + up to 500 speed bonus, linear on remaining time.
 * Wrong or no answer: 0. A slide without a timer has no speed dimension,
 * so a correct answer scores the base 500 only.
 */
export function computeQuizScore(input: QuizScoreInput): number {
  if (!input.isCorrect) return 0;
  const { answeredAt, slideShownAt, timerSeconds } = input;
  if (timerSeconds === null || timerSeconds <= 0) {
    return QUIZ_BASE_POINTS;
  }
  const totalMs = timerSeconds * 1000;
  const remainingMs = totalMs - (answeredAt - slideShownAt);
  const fraction = Math.min(1, Math.max(0, remainingMs / totalMs));
  return QUIZ_BASE_POINTS + Math.round(QUIZ_MAX_SPEED_BONUS * fraction);
}
