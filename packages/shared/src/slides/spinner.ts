import { z } from "zod";
import { opaqueIdSchema } from "../protocol/input-limits";
import type { SlideTypeDefinition } from "./types";

const titleField = z.string().trim().max(200).default("");

// Spinner wheel: spectators only, no player payload. The winner is drawn
// server-side by pickSpinnerWinner; clients only animate.
export const spinnerSlideDataObject = z.object({
  type: z.literal("spinner"),
  title: titleField,
});
export type SpinnerSlideData = z.infer<typeof spinnerSlideDataObject>;

export type SpinnerPlayerPayload = null;

export interface SpinnerAggregate {
  type: "spinner",

}

export function aggregateSpinner(): SpinnerAggregate {
  return { type: "spinner" };
}

/**
 * Server-side random draw for the spinner wheel. Pure: the RNG is injected
 * so tests are deterministic. Returns null when nobody is eligible.
 */
export function pickSpinnerWinner(
  eligibleIds: readonly string[],
  randInt: (minInclusive: number, maxExclusive: number) => number,
): string | null {
  if (eligibleIds.length === 0) return null;
  const idx = randInt(0, eligibleIds.length);
  return eligibleIds[Math.min(Math.max(idx, 0), eligibleIds.length - 1)] ?? null;
}

// ---- host actions / slide events of the spinner type ----
// The draw result is broadcast to the room as a slide:event named
// "spin_result"; the server draws the winner, clients only animate.

export interface SpinResultPayload {
  slideId: string;
  winnerId: string;
  winnerName: string;
  eligibleIds: string[];
  excludedIds: string[];
  /** Server clock ms of the draw; used by clients as the spin animation key. */
  spunAt: number;
}

/** Payload of the host action "spin_remove" (exclude a participant from future spins). */
export const spinRemoveActionSchema = z.object({
  participantId: opaqueIdSchema,
});
export type SpinRemoveActionPayload = z.infer<typeof spinRemoveActionSchema>;

/** Key under which the spinner handler stores the excluded ids in the room slideState. */
export const SPINNER_EXCLUDED_KEY = "excludedIds";

/**
 * Key under which the engine stores the random wheel color assignment
 * ({ participantId: color }) in the room slideState. Recomputed (all colors
 * reshuffled) whenever a participant joins or leaves while the spinner slide
 * is current; the slideState resets on slide change, so colors are per-slide.
 */
export const SPINNER_COLORS_KEY = "wheelColors";

export const spinnerDefinition: SlideTypeDefinition<
  SpinnerSlideData,
  SpinnerPlayerPayload,
  SpinnerAggregate
> = {
  type: "spinner",
  category: "interactive",
  dataSchema: spinnerSlideDataObject,
  // Spectators: no player payload accepted on this slide type.
  playerPayloadSchema: null,
  aggregate: () => aggregateSpinner(),
  defaultData: () => ({ type: "spinner", title: "" }),
  answerPolicy: "none",
  liveResults: false,
  revealOnAdvance: false,
  revealsAnswer: false,
};
