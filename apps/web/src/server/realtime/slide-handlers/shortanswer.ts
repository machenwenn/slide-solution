import {
  aggregateShortAnswer,
  isAcceptedShortAnswer,
  type ShortAnswerPlayerPayload,
  type ShortAnswerSlideData,
} from "@slide-solution/shared";

import { buildScoredQuestionResults } from "./scored-question";

import type { SlideHandler } from "./types";

// Short answer: scored question slide. The submitted word is matched
// case-insensitively (trimmed, whitespace-collapsed) against the accepted
// answers configured on the deck; scoring happens at reveal time, server-side.

export const shortAnswerHandler: SlideHandler = {
  buildResults: (ctx) => {
    const data = ctx.slide.data as ShortAnswerSlideData;
    return buildScoredQuestionResults(
      ctx,
      (a) => isAcceptedShortAnswer((a.payload as ShortAnswerPlayerPayload).text, data.acceptedAnswers),
      aggregateShortAnswer(
        ctx.answers.map((a) => a.payload as ShortAnswerPlayerPayload),
        data,
      ),
    );
  },
};
