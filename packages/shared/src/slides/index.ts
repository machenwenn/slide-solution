import { z } from "zod";
import { correctOrderDefinition, correctOrderSlideDataObject } from "./correctorder";

import { matchPairsDefinition, matchPairsSlideDataObject } from "./matchpairs";

import { leaderboardDefinition, leaderboardSlideDataObject } from "./leaderboard";
import {
  contentDefinition,
  contentSlideDataObject,
  currentGraphicDocument,
  deriveContentLegacyFields,
} from "./content";
import { openTextDefinition, openTextSlideDataObject } from "./opentext";

import { shortAnswerDefinition, shortAnswerSlideDataObject } from "./shortanswer";

import { trueFalseDefinition, trueFalseSlideDataObject } from "./truefalse";
import { pollDefinition, pollSlideDataObject } from "./poll";
import { correctIndexesOf, pickAnswerDefinition, pickAnswerSlideDataObject } from "./pickanswer";
import { spinnerDefinition, spinnerSlideDataObject } from "./spinner";
import type { SlideCategory, SlideTypeDefinition } from "./types";
import { wordCloudDefinition, wordCloudSlideDataObject } from "./wordcloud";
import type { CorrectOrderAggregate } from "./correctorder";

import type { MatchPairsAggregate } from "./matchpairs";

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
  "matchpairs",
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
    matchPairsSlideDataObject,
  ])
  .superRefine((data, ctx) => {
    if (data.type === "content") {
      const graphic = currentGraphicDocument(data.graphic);
      if (graphic) {
        try {
          const derived = deriveContentLegacyFields(graphic);
          if (data.title !== derived.title) {
            ctx.addIssue({
              code: "custom",
              path: ["title"],
              message: "Content title must be derived from the structured graphic",
            });
          }
          if (data.body !== derived.body) {
            ctx.addIssue({
              code: "custom",
              path: ["body"],
              message: "Content body must be derived from the structured graphic",
            });
          }
        } catch (error) {
          ctx.addIssue({
            code: "custom",
            path: ["graphic"],
            message: error instanceof Error ? error.message : "Invalid derived content fields",
          });
        }
      }
    }
    if (data.type === "pickanswer") {
      const correct = correctIndexesOf(data);
      if (correct.length === 0) {
        ctx.addIssue({
          code: "custom",
          path: ["correctIndexes"],
          message: "at least one correct answer is required",
        });
      }
      for (const idx of correct) {
        if (idx >= data.options.length) {
          ctx.addIssue({
            code: "custom",
            path: ["correctIndexes"],
            message: "correct indexes must reference existing options",
          });
        }
      }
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
  matchpairs: matchPairsDefinition,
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
  | CorrectOrderAggregate
  | MatchPairsAggregate;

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

/** Deck-editor group of a slide type ("quiz" | "content" | "interactive"). */
export function slideCategory(type: string): SlideCategory | undefined {
  return getSlideDefinition(type)?.category;
}

/**
 * True for scored question slides (pickanswer, truefalse, shortanswer,
 * correctorder, matchpairs...): they auto-insert a leaderboard slide after
 * them and share the question-only editor layout.
 */
export function isQuizCategory(type: string): boolean {
  return slideCategory(type) === "quiz";
}

/**
 * Human-readable label for a slide in lists and panels. Question slides carry
 * no title (the question is the content), so fall back to question, then
 * prompt, then the first line of the body, then the type name — never an
 * "(untitled)" placeholder. Legacy rows may still hold a title in the DB and
 * snapshots (the quiz->pickanswer migration kept the field): it is ignored
 * here for quiz-category types, which never show a title.
 */
export function slideDisplayTitle(data: SlideData): string {
  if (!isQuizCategory(data.type) && data.title) return data.title;
  if ("question" in data && data.question) return data.question;
  if ("prompt" in data && data.prompt) return data.prompt;
  if ("body" in data && data.body) return data.body.split("\n")[0] ?? data.type;
  return data.type;
}

/**
 * Heading shown above a slide's content on player/projector/host surfaces.
 * Quiz-category editors have no title field, so a legacy title still present
 * in stored data is ignored there (kept in DB, never displayed).
 */
export function slideHeadingTitle(data: unknown, fallback: string): string {
  // PublicSlide.data is unknown (phase-masked); call sites pass the raw data.
  const d = data as SlideData;
  if (isQuizCategory(d.type)) return fallback;
  return d.title || fallback;
}

export * from "./types";
export * from "./leaderboard";
export * from "./pickanswer";
export * from "./content";
export * from "./content-compositions";
export * from "./content-reading";
export * from "./poll";
export * from "./wordcloud";
export * from "./opentext";
export * from "./spinner";

export * from "./truefalse";

export * from "./shortanswer";

export * from "./correctorder";

export * from "./matchpairs";

export * from "./shuffle";

export * from "./names";
