import { z } from "zod";

import type { SessionPhase } from "../session";

import { deterministicShufflePermutation } from "./shuffle";

import type { SlideTypeDefinition } from "./types";

const titleField = z.string().trim().max(200).default("");

/** Statement bounds for the ordering question: 2 minimum, 10 maximum. */
export const CORRECT_ORDER_MIN_STATEMENTS = 2;
export const CORRECT_ORDER_MAX_STATEMENTS = 10;

export const correctOrderSlideDataObject = z.object({
  type: z.literal("correctorder"),
  title: titleField,
  question: z.string().trim().min(1).max(500),
  /**
   * Statements in the CORRECT order (index 0 = first). This order is the
   * answer key: pre-reveal, `mask` serves them shuffled (see below).
   */
  statements: z
    .array(z.string().trim().min(1).max(200))
    .min(CORRECT_ORDER_MIN_STATEMENTS)
    .max(CORRECT_ORDER_MAX_STATEMENTS),
});

export type CorrectOrderSlideData = z.infer<typeof correctOrderSlideDataObject>;

/**
 * Player payload: the statements rearranged by drag & drop, expressed as
 * DISPLAY indexes — order[k] is the display index of the statement the player
 * placed at position k. Must be a permutation of 0..n-1 (n checked against the
 * slide data server-side by isCorrectOrder).
 */
export const correctOrderPlayerPayloadSchema = z
  .object({
    order: z.array(z.number().int().min(0)).max(CORRECT_ORDER_MAX_STATEMENTS),
  })
  .superRefine((p, ctx) => {
    if (new Set(p.order).size !== p.order.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["order"],
        message: "order must not contain duplicate indexes",
      });
    }
  });

export type CorrectOrderPlayerPayload = z.infer<typeof correctOrderPlayerPayloadSchema>;

/**
 * Fixed seed for the display shuffle. The permutation is a pure function of
 * the statement count, so the server (mask + scoring) and every client
 * compute the identical arrangement.
 */
const DISPLAY_SHUFFLE_SEED = 0x9e3779b9;

/**
 * Display permutation: displayPermutation[p] = configured index of the
 * statement shown at display position p. Deterministic; never the identity
 * for length >= 2, so the correct order is never visible pre-reveal.
 */
export function correctOrderDisplayPermutation(length: number): number[] {
  return deterministicShufflePermutation(length, DISPLAY_SHUFFLE_SEED);
}

/**
 * True when the submitted display-order permutation reproduces the
 * configured order: the configured index brought to position k must be k.
 * Anything that is not a full permutation of 0..n-1 is simply incorrect.
 */
export function isCorrectOrder(order: number[], statementCount: number): boolean {
  if (order.length !== statementCount) return false;
  const perm = correctOrderDisplayPermutation(statementCount);
  const seen = new Set<number>();
  for (const d of order) {
    if (!Number.isInteger(d) || d < 0 || d >= statementCount || seen.has(d)) {
      return false;
    }
    seen.add(d);
  }
  return order.every((d, k) => perm[d] === k);
}

/**
 * Pure reorder for the player UI (shared by drag&drop and tap/keyboard
 * alternatives): moves the item at `from` to position `to`. Out-of-range or
 * no-op moves return an unchanged copy — no element is ever lost or duplicated.
 */
export function moveItem<T>(order: T[], from: number, to: number): T[] {
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= order.length ||
    to >= order.length
  ) {
    return [...order];
  }
  const next = [...order];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved as T);
  return next;
}

export interface CorrectOrderAggregate {
  type: "correctorder",

  total: number;
  correctCount: number;
  /** Configured (correct) order as index sequence, for the reveal screen. */
  correctOrder: number[];
}

export function aggregateCorrectOrder(
  payloads: CorrectOrderPlayerPayload[],
  data: CorrectOrderSlideData,
): CorrectOrderAggregate {
  let correctCount = 0;
  for (const p of payloads) {
    if (isCorrectOrder(p.order, data.statements.length)) correctCount += 1;
  }
  return {
    type: "correctorder",
    total: payloads.length,
    correctCount,
    correctOrder: data.statements.map((_, i) => i),
  };
}

const REVEALED_PHASES: readonly SessionPhase[] = [
  "reveal",
  "leaderboard",
  "ended",
];

export const correctOrderDefinition: SlideTypeDefinition<
  CorrectOrderSlideData,
  CorrectOrderPlayerPayload,
  CorrectOrderAggregate
> = {
  type: "correctorder",
  category: "quiz",
  dataSchema: correctOrderSlideDataObject,
  playerPayloadSchema: correctOrderPlayerPayloadSchema,
  aggregate: aggregateCorrectOrder,
  defaultData: () => ({
    type: "correctorder",
    title: "",
    question: "Put these in the correct order",
    statements: ["Statement 1", "Statement 2"],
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
      // Reveal: statements in the configured (correct) order.
      return { ...base, statements: data.statements };
    }
    // Pre-reveal: same statements, shuffled — the configured order is the
    // answer key and must not be visible while players drag & drop.
    const perm = correctOrderDisplayPermutation(data.statements.length);
    return { ...base, statements: perm.map((i) => data.statements[i] as string) };
  },
};
