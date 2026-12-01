import {
  aggregateWordCloud,
  type WordCloudPlayerPayload,
} from "@slide-solution/shared";
import type { SlideHandler } from "./types";

export const wordCloudHandler: SlideHandler = {
  async buildResults({ slide, answers }) {
    return {
      slideId: slide.id,
      aggregate: aggregateWordCloud(
        answers.map((a) => a.payload as WordCloudPlayerPayload),
      ),
    };
  },
};
