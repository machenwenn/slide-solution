// Live reactions (emoji feedback from participants during a session).
// Data-driven on purpose: adding/removing a reaction = one entry here (and
// one i18n label), the player bar, the projector strip and the animation all
// render from REACTION_TYPES, so no UI code changes.
// Order matters: it is the display order on the player bar and projector strip.

export const REACTION_TYPES = ["thumbsup", "heart", "laugh", "wow", "sad", "party"] as const;

export type ReactionType = (typeof REACTION_TYPES)[number];

/** Emoji rendered for each reaction on player + projector screens. */
export const REACTION_EMOJI: Record<ReactionType, string> = {
  thumbsup: "👍",
  heart: "❤️",
  laugh: "😂",
  wow: "😮",
  sad: "😢",
  party: "🥳",
};

export type ReactionCounts = Record<ReactionType, number>;

export function isReactionType(value: unknown): value is ReactionType {
  return (
    typeof value === "string" &&
    (REACTION_TYPES as readonly string[]).includes(value)
  );
}

/** Zeroed tally covering every declared reaction type (data-driven). */
export function emptyReactionCounts(): ReactionCounts {
  return Object.fromEntries(REACTION_TYPES.map((t) => [t, 0])) as ReactionCounts;
}

/**
 * Anti-flood: minimum interval between two reactions of the SAME participant
 * (0.5s = at most 2 reactions/second per player).
 */
export const REACTION_MIN_INTERVAL_MS = 500;

/** Pure throttle predicate: true when the participant may react again at now. */
export function canReact(
  lastReactAt: number,
  now: number,
  minIntervalMs: number = REACTION_MIN_INTERVAL_MS,
): boolean {
  return now - lastReactAt >= minIntervalMs;
}

/** Pure reducer: returns a new counts object with the reaction incremented. */
export function applyReaction(
  counts: ReactionCounts,
  type: ReactionType,
): ReactionCounts {
  return { ...counts, [type]: counts[type] + 1 };
}
