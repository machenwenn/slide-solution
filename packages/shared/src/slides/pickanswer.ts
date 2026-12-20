import { z } from "zod";
import type { SessionPhase } from "../session";
import type { SlideTypeDefinition } from "./types";

const titleField = z.string().trim().max(200).default("");

export const pickAnswerSlideDataObject = z.object({
  type: z.literal("pickanswer"),
  title: titleField,
  question: z.string().trim().min(1).max(500),
  options: z.array(z.string().trim().min(1).max(200)).min(2).max(4),
  correctIndex: z.number().int().min(0),
});
export type PickAnswerSlideData = z.infer<typeof pickAnswerSlideDataObject>;

export const pickAnswerPlayerPayloadSchema = z.object({
  optionIndex: z.number().int().min(0),
});
export type PickAnswerPlayerPayload = z.infer<typeof pickAnswerPlayerPayloadSchema>;

export interface PickAnswerAggregate {
  type: "pickanswer",

  counts: number[];
  total: number;
  correctIndex: number;
}

export function aggregatePickAnswer(
  payloads: PickAnswerPlayerPayload[],
  data: PickAnswerSlideData,
): PickAnswerAggregate {
  const counts = data.options.map(() => 0);
  for (const p of payloads) {
    const idx = p.optionIndex;
    if (idx >= 0 && idx < counts.length) {
      counts[idx] = (counts[idx] ?? 0) + 1;
    }
  }
  return { type: "pickanswer", counts, total: payloads.length, correctIndex: data.correctIndex };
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
    };
    return REVEALED_PHASES.includes(phase)
      ? { ...base, correctIndex: data.correctIndex }
      : base;
  },
};
