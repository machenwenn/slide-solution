import { z } from "zod";
import type { SessionPhase } from "../session";
import type { SlideTypeDefinition } from "./types";

const titleField = z.string().trim().max(200).default("");

export const quizSlideDataObject = z.object({
  type: z.literal("quiz"),
  title: titleField,
  question: z.string().trim().min(1).max(500),
  options: z.array(z.string().trim().min(1).max(200)).min(2).max(4),
  correctIndex: z.number().int().min(0),
});
export type QuizSlideData = z.infer<typeof quizSlideDataObject>;

export const quizPlayerPayloadSchema = z.object({
  optionIndex: z.number().int().min(0),
});
export type QuizPlayerPayload = z.infer<typeof quizPlayerPayloadSchema>;

export interface QuizAggregate {
  type: "quiz";
  counts: number[];
  total: number;
  correctIndex: number;
}

export function aggregateQuiz(
  payloads: QuizPlayerPayload[],
  data: QuizSlideData,
): QuizAggregate {
  const counts = data.options.map(() => 0);
  for (const p of payloads) {
    const idx = p.optionIndex;
    if (idx >= 0 && idx < counts.length) {
      counts[idx] = (counts[idx] ?? 0) + 1;
    }
  }
  return { type: "quiz", counts, total: payloads.length, correctIndex: data.correctIndex };
}

const REVEALED_PHASES: readonly SessionPhase[] = [
  "reveal",
  "leaderboard",
  "ended",
];

export const quizDefinition: SlideTypeDefinition<
  QuizSlideData,
  QuizPlayerPayload,
  QuizAggregate
> = {
  type: "quiz",
  dataSchema: quizSlideDataObject,
  playerPayloadSchema: quizPlayerPayloadSchema,
  aggregate: aggregateQuiz,
  defaultData: () => ({
    type: "quiz",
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
