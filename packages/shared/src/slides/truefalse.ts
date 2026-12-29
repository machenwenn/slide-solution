import { z } from "zod";

import type { SessionPhase } from "../session/session";

import type { SlideTypeDefinition } from "./types";

const titleField = z.string().trim().max(200).default("");

export const trueFalseSlideDataObject = z.object({
  type: z.literal("truefalse"),
  title: titleField,
  question: z.string().trim().min(1).max(500),
  correctAnswer: z.boolean(),
});

export type TrueFalseSlideData = z.infer<typeof trueFalseSlideDataObject>;

export const trueFalsePlayerPayloadSchema = z.object({
  answer: z.boolean(),
});

export type TrueFalsePlayerPayload = z.infer<typeof trueFalsePlayerPayloadSchema>;

export interface TrueFalseAggregate {
  type: "truefalse",

  trueCount: number;
  falseCount: number;
  total: number;
  correctAnswer: boolean;
}

export function aggregateTrueFalse(
  payloads: TrueFalsePlayerPayload[],
  data: TrueFalseSlideData,
): TrueFalseAggregate {
  let trueCount = 0;
  let falseCount = 0;
  for (const p of payloads) {
    if (p.answer) trueCount += 1;
    else falseCount += 1;
  }
  return {
    type: "truefalse",
    trueCount,
    falseCount,
    total: payloads.length,
    correctAnswer: data.correctAnswer,
  };
}

const REVEALED_PHASES: readonly SessionPhase[] = [
  "reveal",
  "leaderboard",
  "ended",
];

export const trueFalseDefinition: SlideTypeDefinition<
  TrueFalseSlideData,
  TrueFalsePlayerPayload,
  TrueFalseAggregate
> = {
  type: "truefalse",
  category: "quiz",
  dataSchema: trueFalseSlideDataObject,
  playerPayloadSchema: trueFalsePlayerPayloadSchema,
  aggregate: aggregateTrueFalse,
  defaultData: () => ({
    type: "truefalse",
    title: "",
    question: "New true/false question",
    correctAnswer: true,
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
    return REVEALED_PHASES.includes(phase)
      ? { ...base, correctAnswer: data.correctAnswer }
      : base;
  },
};
