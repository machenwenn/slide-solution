import { z } from "zod";

import type { SessionPhase } from "../session/session";

import type { SlideTypeDefinition } from "./types";

const titleField = z.string().trim().max(200).default("");

/** Accepted-answer bounds: at least one valid answer, a sane editor cap. */
export const SHORT_ANSWER_MAX_ANSWERS = 20;
export const SHORT_ANSWER_MAX_LENGTH = 100;

export const shortAnswerSlideDataObject = z.object({
  type: z.literal("shortanswer"),
  title: titleField,
  question: z.string().trim().min(1).max(500),
  acceptedAnswers: z
    .array(z.string().trim().min(1).max(SHORT_ANSWER_MAX_LENGTH))
    .min(1)
    .max(SHORT_ANSWER_MAX_ANSWERS),
});

export type ShortAnswerSlideData = z.infer<typeof shortAnswerSlideDataObject>;

export const shortAnswerPlayerPayloadSchema = z.object({
  text: z.string().trim().min(1).max(SHORT_ANSWER_MAX_LENGTH),
});

export type ShortAnswerPlayerPayload = z.infer<typeof shortAnswerPlayerPayloadSchema>;

/**
 * Normalization for answer matching: trim, collapse inner whitespace,
 * case-insensitive. Pure so the server handler and the tests share it.
 */
export function normalizeShortAnswer(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

/** True when the submitted text matches any accepted answer (normalized). */
export function isAcceptedShortAnswer(
  text: string,
  acceptedAnswers: string[],
): boolean {
  const normalized = normalizeShortAnswer(text);
  return acceptedAnswers.some((a) => normalizeShortAnswer(a) === normalized);
}

export interface ShortAnswerAggregate {
  type: "shortanswer",

  total: number;
  correctCount: number;
}

export function aggregateShortAnswer(
  payloads: ShortAnswerPlayerPayload[],
  data: ShortAnswerSlideData,
): ShortAnswerAggregate {
  let correctCount = 0;
  for (const p of payloads) {
    if (isAcceptedShortAnswer(p.text, data.acceptedAnswers)) correctCount += 1;
  }
  return { type: "shortanswer", total: payloads.length, correctCount };
}

const REVEALED_PHASES: readonly SessionPhase[] = [
  "reveal",
  "leaderboard",
  "ended",
];

export const shortAnswerDefinition: SlideTypeDefinition<
  ShortAnswerSlideData,
  ShortAnswerPlayerPayload,
  ShortAnswerAggregate
> = {
  type: "shortanswer",
  category: "quiz",
  dataSchema: shortAnswerSlideDataObject,
  playerPayloadSchema: shortAnswerPlayerPayloadSchema,
  aggregate: aggregateShortAnswer,
  defaultData: () => ({
    type: "shortanswer",
    title: "",
    question: "New short answer question",
    acceptedAnswers: ["Answer"],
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
    // The accepted answers are the answer key: hidden until reveal.
    return REVEALED_PHASES.includes(phase)
      ? { ...base, acceptedAnswers: data.acceptedAnswers }
      : base;
  },
};
