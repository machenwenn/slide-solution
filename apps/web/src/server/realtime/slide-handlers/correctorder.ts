import {
  aggregateCorrectOrder,
  isCorrectOrder,
  type CorrectOrderPlayerPayload,
  type CorrectOrderSlideData,
} from "@slide-solution/shared";

import { buildScoredQuestionResults } from "./scored-question";

import type { SlideHandler } from "./types";

// Correct order: scored question slide. Players drag & drop the statements
// (served shuffled pre-reveal) and submit a display-index permutation; the
// answer is correct when it reproduces the configured order. Scored at reveal
// time like quiz, server-side only.

export const correctOrderHandler: SlideHandler = {
  buildResults: (ctx) => {
    const data = ctx.slide.data as CorrectOrderSlideData;
    return buildScoredQuestionResults(
      ctx,
      (a) => isCorrectOrder((a.payload as CorrectOrderPlayerPayload).order, data.statements.length),
      aggregateCorrectOrder(
        ctx.answers.map((a) => a.payload as CorrectOrderPlayerPayload),
        data,
      ),
    );
  },
};
