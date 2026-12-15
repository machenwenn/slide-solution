import { z } from "zod";

/** Per-slide timer bounds (seconds). The server is the only enforcer (ADR 0004);
 *  these constants/schema are shared so the editor UI and the API agree. */
export const SLIDE_TIMER_MIN_SECONDS = 5;
export const SLIDE_TIMER_MAX_SECONDS = 300;

/** Timer input schema: integer seconds within bounds, or null/undefined = no timer. */
export const slideTimerSchema = z
  .number()
  .int()
  .min(SLIDE_TIMER_MIN_SECONDS)
  .max(SLIDE_TIMER_MAX_SECONDS)
  .nullish();

/**
 * Fraction (0..1) of a countdown bar to display, from the remaining whole
 * seconds (server-derived) and the slide's total timer. Clamped so a
 * late render or a clock skew never overflows the bar.
 */
export function countdownFraction(
  remainingSeconds: number,
  totalSeconds: number,
): number {
  if (totalSeconds <= 0) return 0;
  return Math.min(1, Math.max(0, remainingSeconds / totalSeconds));
}
