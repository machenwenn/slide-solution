import { z } from "zod";
import { leaderboardDefinition, leaderboardSlideDataObject } from "./leaderboard";
import { contentDefinition, contentSlideDataObject } from "./content";
import { openTextDefinition, openTextSlideDataObject } from "./opentext";
import { pollDefinition, pollSlideDataObject } from "./poll";
import { quizDefinition, quizSlideDataObject } from "./quiz";
import { spinnerDefinition, spinnerSlideDataObject } from "./spinner";
import type { SlideTypeDefinition } from "./types";
import { wordCloudDefinition, wordCloudSlideDataObject } from "./wordcloud";
import type { LeaderboardAggregate } from "./leaderboard";
import type { ContentAggregate } from "./content";
import type { OpenTextAggregate } from "./opentext";
import type { PollAggregate } from "./poll";
import type { QuizAggregate } from "./quiz";
import type { SpinnerAggregate } from "./spinner";
import type { WordCloudAggregate } from "./wordcloud";

// Registry of all slide types. This file is the single place that lists them:
// adding a slide type = one module in this folder + one entry here (and one
// server handler + one UI component set, see docs/architecture.md §5).

export const SLIDE_TYPES = [
  "quiz",
  "leaderboard",
  "content",
  "poll",
  "wordcloud",
  "opentext",
  "spinner",
] as const;
export type SlideTypeName = (typeof SLIDE_TYPES)[number];

export const slideDataSchema = z
  .discriminatedUnion("type", [
    quizSlideDataObject,
    leaderboardSlideDataObject,
    contentSlideDataObject,
    pollSlideDataObject,
    wordCloudSlideDataObject,
    openTextSlideDataObject,
    spinnerSlideDataObject,
  ])
  .superRefine((data, ctx) => {
    if (data.type === "quiz" && data.correctIndex >= data.options.length) {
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
  quiz: quizDefinition,
  leaderboard: leaderboardDefinition,
  content: contentDefinition,
  poll: pollDefinition,
  wordcloud: wordCloudDefinition,
  opentext: openTextDefinition,
  spinner: spinnerDefinition,
} as const;
export type SlideDefinition = (typeof slideDefinitions)[keyof typeof slideDefinitions];

export type SlideAggregate =
  | LeaderboardAggregate
  | QuizAggregate
  | ContentAggregate
  | PollAggregate
  | WordCloudAggregate
  | OpenTextAggregate
  | SpinnerAggregate;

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
export * from "./quiz";
export * from "./content";
export * from "./poll";
export * from "./wordcloud";
export * from "./opentext";
export * from "./spinner";
