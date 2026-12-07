"use client";

import { REACTION_EMOJI, type ReactionType } from "@slide-solution/shared";

export interface ReactionBurstProps {
  /** Unique key of this burst instance (removed via onDone when the animation ends). */
  id: number;
  type: ReactionType;
  onDone?: (id: number) => void;
}

/**
 * One floating reaction on the projector: the emoji appears above its anchor
 * with a fade-in, rises slightly, then fades out (CSS keyframes
 * `reaction-float`, defined in the app's globals.css). Animation details are
 * expected to evolve — keep them in this component (and those keyframes) only.
 */
export function ReactionBurst({ id, type, onDone }: ReactionBurstProps) {
  return (
    <span
      aria-hidden="true"
      onAnimationEnd={() => onDone?.(id)}
      className="animate-reaction-float pointer-events-none absolute -top-3 left-1/2 text-2xl"
    >
      {REACTION_EMOJI[type]}
    </span>
  );
}
