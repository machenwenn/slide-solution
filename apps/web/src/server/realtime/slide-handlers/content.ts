import { aggregateContent } from "@slide-solution/shared";
import type { SlideHandler } from "./types";

export const contentHandler: SlideHandler = {
  buildResults({ slide }) {
    return Promise.resolve({ slideId: slide.id, aggregate: aggregateContent() });
  },
};
