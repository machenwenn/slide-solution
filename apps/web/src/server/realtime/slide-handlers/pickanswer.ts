import {
  aggregatePickAnswer,
  isPickAnswerCorrect,
  type PickAnswerPlayerPayload,
  type PickAnswerSlideData,
} from "@slide-solution/shared";
import { applyScoreValues, attributeQuizScores } from "./score-attribution";
import type { SlideHandler } from "./types";

export const pickAnswerHandler: SlideHandler = {
  async buildResults(ctx) {
    const { slide, answers } = ctx;
    const data = slide.data as PickAnswerSlideData;
    const records = answers.map((answer) => {
      const payload = answer.payload as PickAnswerPlayerPayload;
      return {
        optionIndex: payload.optionIndex,
        optionIndexes: payload.optionIndexes,
      };
    });
    const scores = await attributeQuizScores(ctx, (answer) =>
      isPickAnswerCorrect(answer.payload as PickAnswerPlayerPayload, data),
    );
    applyScoreValues(ctx.room, scores);
    return {
      slideId: slide.id,
      aggregate: aggregatePickAnswer(records, data),
    };
  },
};
