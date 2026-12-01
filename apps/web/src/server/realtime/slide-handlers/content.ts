import { aggregateContent } from "@slide-solution/shared";
import type { SlideHandler } from "./types";

export const contentHandler: SlideHandler = {
  async buildResults({ slide }) {
    return { slideId: slide.id, aggregate: aggregateContent() };
  },
};
