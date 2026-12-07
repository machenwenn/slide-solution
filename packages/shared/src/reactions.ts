// Live reactions (emoji feedback from participants during a session).
// Data-driven on purpose: adding/removing a reaction = one entry here (and
// one i18n label), the player bar, the projector strip and the animation all
// render from REACTION_TYPES, so no UI code changes. MVP ships three.

export const REACTION_TYPES = ["thumbsup", "heart", "sad"] as const;

export type ReactionType = (typeof REACTION_TYPES)[number];

/** Emoji rendered for each reaction on player + projector screens. */
export const REACTION_EMOJI: Record<ReactionType, string> = {
  thumbsup: "👍",
  heart: "❤️",
  sad: "😢",
};

export type ReactionCounts = Record<ReactionType, number>;

export function isReactionType(value: unknown): value is ReactionType {
  return (
    typeof value === "string" &&
    (REACTION_TYPES as readonly string[]).includes(value)
  );
}

export function emptyReactionCounts(): ReactionCounts {
  return { thumbsup: 0, heart: 0, sad: 0 };
}

/** Pure reducer: returns a new counts object with the reaction incremented. */
export function applyReaction(
  counts: ReactionCounts,
  type: ReactionType,
): ReactionCounts {
  return { ...counts, [type]: counts[type] + 1 };
}
