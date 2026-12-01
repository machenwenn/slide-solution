import {
  aggregatePoll,
  type PollPlayerPayload,
  type PollSlideData,
} from "@slide-solution/shared";
import type { SlideHandler } from "./types";

export const pollHandler: SlideHandler = {
  async buildResults({ slide, answers }) {
    return {
      slideId: slide.id,
      aggregate: aggregatePoll(
        answers.map((a) => a.payload as PollPlayerPayload),
        slide.data as PollSlideData,
      ),
    };
  },
};
