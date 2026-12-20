import { correctOrderHandler } from "./correctorder";

import { leaderboardHandler } from "./leaderboard";

import { matchPairsHandler } from "./matchpairs";
import { contentHandler } from "./content";
import { openTextHandler } from "./opentext";
import { pollHandler } from "./poll";
import { pickAnswerHandler } from "./pickanswer";

import { shortAnswerHandler } from "./shortanswer";

import { trueFalseHandler } from "./truefalse";
import { spinnerHandler } from "./spinner";
import type { SlideHandler } from "./types";
import { wordCloudHandler } from "./wordcloud";

// Server-side slide-type handler registry. Adding a slide type = one module
// here + one entry in this map; the engine only calls getSlideHandler().
// Unknown types are impossible in practice (parseSlideData rejects them when
// a room loads), so getSlideHandler may return undefined and callers skip.

const handlers: Record<string, SlideHandler> = {
  pickanswer: pickAnswerHandler,
  leaderboard: leaderboardHandler,
  content: contentHandler,
  poll: pollHandler,
  wordcloud: wordCloudHandler,
  opentext: openTextHandler,
  spinner: spinnerHandler,
  truefalse: trueFalseHandler,
  shortanswer: shortAnswerHandler,
  correctorder: correctOrderHandler,
  matchpairs: matchPairsHandler,
};

export function getSlideHandler(type: string): SlideHandler | undefined {
  return handlers[type];
}

/** Extension point: register a handler for a new slide type at boot. */
export function registerSlideHandler(type: string, handler: SlideHandler): void {
  handlers[type] = handler;
}

export type { SlideHandler, ResultsContext, HostActionContext, HostActionOutcome, AnswerRecord } from "./types";
