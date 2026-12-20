import { z } from "zod";
import { correctOrderDefinition, correctOrderSlideDataObject } from "./correctorder";

import { leaderboardDefinition, leaderboardSlideDataObject } from "./leaderboard";
import { contentDefinition, contentSlideDataObject } from "./content";
import { openTextDefinition, openTextSlideDataObject } from "./opentext";

import { shortAnswerDefinition, shortAnswerSlideDataObject } from "./shortanswer";

import { trueFalseDefinition, trueFalseSlideDataObject } from "./truefalse";
import { pollDefinition, pollSlideDataObject } from "./poll";
import { pickAnswerDefinition, pickAnswerSlideDataObject } from "./pickanswer";
import { spinnerDefinition, spinnerSlideDataObject } from "./spinner";
import type { SlideTypeDefinition } from "./types";
import { wordCloudDefinition, wordCloudSlideDataObject } from "./wordcloud";
import type { CorrectOrderAggregate } from "./correctorder";

import type { LeaderboardAggregate } from "./leaderboard";
import type { ContentAggregate } from "./content";
import type { OpenTextAggregate } from "./opentext";
import type { PollAggregate } from "./poll";
import type { PickAnswerAggregate } from "./pickanswer";

import type { ShortAnswerAggregate } from "./shortanswer";

import type { TrueFalseAggregate } from "./truefalse";
import type { SpinnerAggregate } from "./spinner";
import type { WordCloudAggregate } from "./wordcloud";

// Registry of all slide types. This file is the single place that lists them:
// adding a slide type = one module in this folder + one entry here (and one
// server handler + one UI component set, see docs/architecture.md §5).

export const SLIDE_TYPES = [
  "pickanswer",
  "leaderboard",
  "content",
  "poll",
  "wordcloud",
  "opentext",
  "spinner",
  "truefalse",
  "shortanswer",
  "correctorder",
] as const;
export type SlideTypeName = (typeof SLIDE_TYPES)[number];

export const slideDataSchema = z
  .discriminatedUnion("type", [
    pickAnswerSlideDataObject,
    leaderboardSlideDataObject,
    contentSlideDataObject,
    pollSlideDataObject,
    wordCloudSlideDataObject,
    openTextSlideDataObject,
    spinnerSlideDataObject,
    trueFalseSlideDataObject,
    shortAnswerSlideDataObject,
    correctOrderSlideDataObject,
  ])
  .superRefine((data, ctx) => {
    if (data.type === "pickanswer" && data.correctIndex >= data.options.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["correctIndex"],
        message: "correctIndex must reference an existing option",
      });
    }
  });
export type SlideData = z.infer<typeof slideDataSchema>;

export function parseSlideData(input: unknown): SlideData {
  return slideDataSchema.parse(input);
}

export const slideDefinitions = {
  pickanswer: pickAnswerDefinition,
  leaderboard: leaderboardDefinition,
  content: contentDefinition,
  poll: pollDefinition,
  wordcloud: wordCloudDefinition,
  opentext: openTextDefinition,
  spinner: spinnerDefinition,
  truefalse: trueFalseDefinition,
  shortanswer: shortAnswerDefinition,
  correctorder: correctOrderDefinition,
} as const;
export type SlideDefinition = (typeof slideDefinitions)[keyof typeof slideDefinitions];

export type SlideAggregate =
  | LeaderboardAggregate
  | PickAnswerAggregate
  | ContentAggregate
  | PollAggregate
  | WordCloudAggregate
  | OpenTextAggregate
  | SpinnerAggregate
  | TrueFalseAggregate
  | ShortAnswerAggregate
  | CorrectOrderAggregate;

/**
 * Looks up the declarative definition of a slide type by name.
 * Returns undefined for unknown types (parseSlideData already rejects them
 * when a room loads, so callers can treat undefined as unreachable).
 */
export function getSlideDefinition(
  type: string,
): SlideTypeDefinition<SlideData, unknown, SlideAggregate> | undefined {
  return (slideDefinitions as Record<string, SlideTypeDefinition<SlideData, unknown, SlideAggregate>>)[
    type
  ];
}

export * from "./types";
export * from "./leaderboard";
export * from "./pickanswer";
export * from "./content";
export * from "./poll";
export * from "./wordcloud";
export * from "./opentext";
export * from "./spinner";

export * from "./truefalse";

export * from "./shortanswer";

export * from "./correctorder";
