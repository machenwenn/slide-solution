"use client";

import { t, type PublicSlide } from "@slide-solution/shared";

import { correctOrderSlide } from "./correctorder";

import { leaderboardSlide } from "./leaderboard";

import { matchPairsSlide } from "./matchpairs";
import { contentSlide } from "./content";
import { openTextSlide } from "./opentext";
import { pollSlide } from "./poll";
import { pickAnswerSlide } from "./pickanswer";

import { shortAnswerSlide } from "./shortanswer";

import { trueFalseSlide } from "./truefalse";
import { spinnerSlide } from "./spinner";
import type { RegisteredSlideComponents } from "./types";
import { wordCloudSlide } from "./wordcloud";

// Client-side slide-type component registry. Pages look the current slide's
// type up here and render the matching editor / projector / player / host
// component; nothing in the pages is slide-type specific. Adding a slide
// type = one module in this folder + one entry here. See docs/architecture.md §5.

export const slideComponents: Record<string, RegisteredSlideComponents> = {
  pickanswer: pickAnswerSlide,
  leaderboard: leaderboardSlide,
  content: contentSlide,
  poll: pollSlide,
  wordcloud: wordCloudSlide,
  opentext: openTextSlide,
  spinner: spinnerSlide,
  truefalse: trueFalseSlide,
  shortanswer: shortAnswerSlide,
  correctorder: correctOrderSlide,
  matchpairs: matchPairsSlide,
};

export function getSlideComponents(type: string): RegisteredSlideComponents | undefined {
  return slideComponents[type];
}

export function UnknownSlide({ slide }: { slide: PublicSlide }) {
  // The raw type id stays in the message for diagnostics.
  return (
    <p className="mt-6 text-ink-muted">
      {t("editor.unsupported_slide_type", { type: slide.type })}
    </p>
  );
}

export type {
  SlideComponents,
  SlideReadingComponents,
  RegisteredSlideComponents,
  SlideViewProps,
  SlideEditorProps,
  EditorSlide,
} from "./types";
