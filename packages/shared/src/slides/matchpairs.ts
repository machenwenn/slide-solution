import { z } from "zod";

import type { SessionPhase } from "../session/session";

import { deterministicShufflePermutation } from "./shuffle";

import type { SlideTypeDefinition } from "./types";

const titleField = z.string().trim().max(200).default("");

/** Pair bounds for the matching question: 2 minimum, 10 maximum. */
export const MATCH_PAIRS_MIN_PAIRS = 2;
export const MATCH_PAIRS_MAX_PAIRS = 10;

export const matchPairSchema = z.object({
  prompt: z.string().trim().min(1).max(200),
  answer: z.string().trim().min(1).max(200),
});

export type MatchPair = z.infer<typeof matchPairSchema>;

export const matchPairsSlideDataObject = z.object({
  type: z.literal("matchpairs"),
  title: titleField,
  question: z.string().trim().min(1).max(500),
  /**
   * Pairs aligned by index: pairs[i].answer is the correct match for
   * pairs[i].prompt. The alignment is the answer key: pre-reveal, `mask`
   * serves prompts and answers as two separate, shuffled lists.
   */
  pairs: z.array(matchPairSchema).min(MATCH_PAIRS_MIN_PAIRS).max(MATCH_PAIRS_MAX_PAIRS),
});

export type MatchPairsSlideData = z.infer<typeof matchPairsSlideDataObject>;

/**
 * Player payload: matches[i] = prompt index (in the served prompt list) that
 * the served answer i was dropped on. i indexes the MASKED answer list.
 */
export const matchPairsPlayerPayloadSchema = z.object({
  matches: z.array(z.number().int().min(0)).min(1).max(MATCH_PAIRS_MAX_PAIRS),
});

export type MatchPairsPlayerPayload = z.infer<typeof matchPairsPlayerPayloadSchema>;

/** Fixed seed for the answer-list shuffle served by `mask` (pure, server + clients agree). */
const ANSWER_SHUFFLE_SEED = 0x51ed270b;

/**
 * Answer permutation: answerPermutation[i] = configured pair index of the
 * answer served at masked position i. Deterministic; never the identity for
 * length >= 2, so the prompt/answer alignment is not visible pre-reveal.
 */
export function matchPairsAnswerPermutation(pairCount: number): number[] {
  return deterministicShufflePermutation(pairCount, ANSWER_SHUFFLE_SEED);
}

/**
 * True when every served answer was dropped on its configured prompt:
 * matches[i] must equal answerPermutation[i] for all i. A malformed payload
 * (wrong length, out-of-range or duplicate prompt claim) is simply incorrect.
 */
export function isCorrectMatchPairs(matches: number[], pairCount: number): boolean {
  if (matches.length !== pairCount) return false;
  const perm = matchPairsAnswerPermutation(pairCount);
  const claimed = new Set<number>();
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i] ?? -1;
    const expected = perm[i] ?? -1;
    if (!Number.isInteger(m) || m < 0 || m >= pairCount || claimed.has(m)) return false;
    claimed.add(m);
    if (m !== expected) return false;
  }
  return true;
}

/**
 * Pure placement reducer for the player UI (shared by drag&drop and the
 * tap-to-place fallback): places answer `from` on `promptIndex`. If the
 * prompt was already occupied, the previous answer is evicted back to the
 * pool (null) — never two answers on one prompt, and no answer is lost.
 */
export function placeMatch(
  matches: (number | null)[],
  from: number,
  promptIndex: number,
): (number | null)[] {
  return matches.map((m, i) => {
    if (i === from) return promptIndex;
    if (m === promptIndex) return null; // evict previous occupant of the prompt
    return m;
  });
}

export interface MatchPairsAggregate {
  type: "matchpairs";
  total: number;
  /** Players who matched every pair correctly. */
  correctCount: number;
  /** Per configured pair: how many players matched it correctly. */
  pairCounts: number[];
}

export function aggregateMatchPairs(
  payloads: MatchPairsPlayerPayload[],
  data: MatchPairsSlideData,
): MatchPairsAggregate {
  const n = data.pairs.length;
  const perm = matchPairsAnswerPermutation(n);
  const pairCounts = data.pairs.map(() => 0);
  let correctCount = 0;
  for (const p of payloads) {
    if (!isCorrectMatchPairs(p.matches, n)) continue;
    correctCount += 1;
    for (let i = 0; i < n; i++) {
      const configured = perm[i] ?? -1;
      if (configured >= 0) pairCounts[configured] = (pairCounts[configured] ?? 0) + 1;
    }
  }
  return { type: "matchpairs", total: payloads.length, correctCount, pairCounts };
}

const REVEALED_PHASES: readonly SessionPhase[] = [
  "reveal",
  "leaderboard",
  "ended",
];

export const matchPairsDefinition: SlideTypeDefinition<
  MatchPairsSlideData,
  MatchPairsPlayerPayload,
  MatchPairsAggregate
> = {
  type: "matchpairs",
  category: "quiz",
  dataSchema: matchPairsSlideDataObject,
  playerPayloadSchema: matchPairsPlayerPayloadSchema,
  aggregate: aggregateMatchPairs,
  defaultData: () => ({
    type: "matchpairs",
    title: "",
    question: "Match each answer to the right prompt",
    pairs: [
      { prompt: "Prompt 1", answer: "Answer 1" },
      { prompt: "Prompt 2", answer: "Answer 2" },
    ],
  }),
  // One answer per player, submitted once; results only at reveal.
  answerPolicy: "once",
  liveResults: false,
  revealOnAdvance: true,
  revealsAnswer: true,
  mask(data, phase) {
    const base = {
      type: data.type,
      title: data.title,
      question: data.question,
    };
    if (REVEALED_PHASES.includes(phase)) {
      // Reveal: the full pairs (the answer key) are visible.
      return { ...base, pairs: data.pairs };
    }
    // Pre-reveal: prompts in configured order, answers shuffled — the
    // alignment (the answer key) is never sent to clients.
    const perm = matchPairsAnswerPermutation(data.pairs.length);
    return {
      ...base,
      prompts: data.pairs.map((p) => p.prompt),
      answers: perm.map((i) => data.pairs[i]?.answer ?? ""),
    };
  },
};
