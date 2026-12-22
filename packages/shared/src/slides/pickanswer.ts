import { z } from "zod";
import type { SessionPhase } from "../session";
import type { SlideTypeDefinition } from "./types";

const titleField = z.string().trim().max(200).default("");

// Multi-correct model (spec lot 12), backward compatible by READ-TIME
// NORMALIZATION — no data migration: slide data and answer payloads are JSON
// columns, and every reader goes through correctIndexesOf()/selectedIndexesOf():
// - NEW writes use correctIndexes (slide data) / optionIndexes (player payload).
// - OLD decks, snapshots, sessions, answers and exports keep the legacy single
//   fields correctIndex / optionIndex and are still accepted and scored.

export const pickAnswerSlideDataObject = z.object({
  type: z.literal("pickanswer"),
  title: titleField,
  question: z.string().trim().min(1).max(500),
  options: z.array(z.string().trim().min(1).max(200)).min(2).max(4),
  /** Legacy single-correct index; read via correctIndexesOf(). */
  correctIndex: z.number().int().min(0).optional(),
  /** New multi-correct: option indexes that are correct (at least one). */
  correctIndexes: z.array(z.number().int().min(0)).min(1).max(4).optional(),
  /** Non-revealing flag broadcast in every phase: true when more than one
   *  option is correct, so the player UI can offer multi-select WITHOUT
   *  disclosing which options (or how many exactly beyond "several"). */
  multiCorrect: z.boolean().optional(),
});
export type PickAnswerSlideData = z.infer<typeof pickAnswerSlideDataObject>;

/** Normalized correct option indexes: the new array wins; the legacy single
 *  index is the fallback. Deduplicated, order preserved. */
export function correctIndexesOf(data: {
  correctIndex?: number;
  correctIndexes?: number[];
}): number[] {
  if (data.correctIndexes && data.correctIndexes.length > 0) {
    return [...new Set(data.correctIndexes)];
  }
  return typeof data.correctIndex === "number" ? [data.correctIndex] : [];
}

export const pickAnswerPlayerPayloadSchema = z
  .object({
    /** Legacy single selection; read via selectedIndexesOf(). */
    optionIndex: z.number().int().min(0).optional(),
    /** New multi-selection: the option indexes chosen by the player. */
    optionIndexes: z.array(z.number().int().min(0)).min(1).max(4).optional(),
  })
  .refine((p) => (p.optionIndexes?.length ?? 0) > 0 || typeof p.optionIndex === "number", {
    message: "optionIndexes or optionIndex is required",
  });
export type PickAnswerPlayerPayload = z.infer<typeof pickAnswerPlayerPayloadSchema>;

/** Normalized selected option indexes of a player payload (legacy or multi). */
export function selectedIndexesOf(p: {
  optionIndex?: number;
  optionIndexes?: number[];
}): number[] {
  if (p.optionIndexes && p.optionIndexes.length > 0) {
    return [...new Set(p.optionIndexes)];
  }
  return typeof p.optionIndex === "number" ? [p.optionIndex] : [];
}

export interface PickAnswerAggregate {
  type: "pickanswer";
  /** Votes per option (a multi-selection counts once per chosen option). */
  counts: number[];
  total: number;
  /** Legacy: first correct index, kept for old consumers and exports. */
  correctIndex: number;
  /** All correct indexes (shown at reveal). */
  correctIndexes: number[];
}

export function aggregatePickAnswer(
  payloads: PickAnswerPlayerPayload[],
  data: PickAnswerSlideData,
): PickAnswerAggregate {
  const counts = data.options.map(() => 0);
  for (const p of payloads) {
    for (const idx of selectedIndexesOf(p)) {
      if (idx >= 0 && idx < counts.length) {
        counts[idx] = (counts[idx] ?? 0) + 1;
      }
    }
  }
  const correctIndexes = correctIndexesOf(data);
  return {
    type: "pickanswer",
    counts,
    total: payloads.length,
    correctIndex: correctIndexes[0] ?? -1,
    correctIndexes,
  };
}

const REVEALED_PHASES: readonly SessionPhase[] = [
  "reveal",
  "leaderboard",
  "ended",
];

export const pickAnswerDefinition: SlideTypeDefinition<
  PickAnswerSlideData,
  PickAnswerPlayerPayload,
  PickAnswerAggregate
> = {
  type: "pickanswer",
  category: "quiz",
  dataSchema: pickAnswerSlideDataObject,
  playerPayloadSchema: pickAnswerPlayerPayloadSchema,
  aggregate: aggregatePickAnswer,
  defaultData: () => ({
    type: "pickanswer",
    title: "",
    question: "New question",
    options: ["Option 1", "Option 2"],
    correctIndex: 0,
    correctIndexes: [0],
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
      options: data.options,
      multiCorrect: correctIndexesOf(data).length > 1,
    };
    // All correct answers stay hidden until the reveal phases.
    return REVEALED_PHASES.includes(phase)
      ? {
          ...base,
          correctIndex: correctIndexesOf(data)[0] ?? -1,
          correctIndexes: correctIndexesOf(data),
        }
      : base;
  },
};
