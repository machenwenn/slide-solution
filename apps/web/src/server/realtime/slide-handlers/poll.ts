import {
  aggregatePoll,
  type PollPlayerPayload,
  type PollSlideData,
} from "@slide-solution/shared";
import type { SlideHandler } from "./types";

export const pollHandler: SlideHandler = {
  buildResults({ slide, answers }) {
    return Promise.resolve({
      slideId: slide.id,
      aggregate: aggregatePoll(
        answers.map((a) => a.payload as PollPlayerPayload),
        slide.data as PollSlideData,
      ),
    });
  },
};
