import {
  contentReadingDefinition,
} from "./content";
import { nonContentSlideDefinitions } from "./registry-shared";
import type { SlideAggregate, SlideData } from "./index";
import type { SlideTypeDefinition } from "./types";

export type SlideReadingDefinition = Omit<
  SlideTypeDefinition<SlideData, unknown, SlideAggregate>,
  "defaultData"
>;

export const readingSlideDefinitions = {
  ...nonContentSlideDefinitions,
  content: contentReadingDefinition,
} as const;

export function getReadingSlideDefinition(type: string): SlideReadingDefinition | undefined {
  return (readingSlideDefinitions as Record<string, SlideReadingDefinition>)[type];
}
