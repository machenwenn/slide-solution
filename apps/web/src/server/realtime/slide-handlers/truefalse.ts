import {
  aggregateTrueFalse,
  type TrueFalsePlayerPayload,
  type TrueFalseSlideData,
} from "@slide-solution/shared";

import { buildScoredQuestionResults } from "./scored-question";

import type { SlideHandler } from "./types";

// True/false: scored question slide. One boolean answer per player; scored at
// reveal time like quiz (correctness + speed bonus, server-side only).

export const trueFalseHandler: SlideHandler = {
  buildResults: (ctx) => {
    const data = ctx.slide.data as TrueFalseSlideData;
    return buildScoredQuestionResults(
      ctx,
      (a) => (a.payload as TrueFalsePlayerPayload).answer === data.correctAnswer,
      aggregateTrueFalse(
        ctx.answers.map((a) => a.payload as TrueFalsePlayerPayload),
        data,
      ),
    );
  },
};
