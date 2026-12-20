import {
  aggregateMatchPairs,
  isCorrectMatchPairs,
  type MatchPairsPlayerPayload,
  type MatchPairsSlideData,
} from "@slide-solution/shared";

import { buildScoredQuestionResults } from "./scored-question";

import type { SlideHandler } from "./types";

// Match pairs: scored question slide. Players drag each served (shuffled)
// answer onto a prompt and submit the matches array; fully correct only when
// every answer lands on its configured prompt. Scored at reveal time like the
// other quiz-category slides, server-side only.

export const matchPairsHandler: SlideHandler = {
  buildResults: (ctx) => {
    const data = ctx.slide.data as MatchPairsSlideData;
    return buildScoredQuestionResults(
      ctx,
      (a) => isCorrectMatchPairs((a.payload as MatchPairsPlayerPayload).matches, data.pairs.length),
      aggregateMatchPairs(
        ctx.answers.map((a) => a.payload as MatchPairsPlayerPayload),
        data,
      ),
    );
  },
};
