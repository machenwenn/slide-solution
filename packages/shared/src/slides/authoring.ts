import {
  contentDataFromGraphic,
  contentReadingDefinition,
  type ContentAggregate,
  type ContentPlayerPayload,
  type ContentSlideData,
} from "./content";
import {
  CONTENT_COMPOSITION_LAYOUTS,
  createContentComposition,
} from "./content-compositions";
import { nonContentSlideDefinitions } from "./registry-shared";
import type { SlideAggregate, SlideData } from "./index";
import type { SlideTypeDefinition } from "./types";

export { CONTENT_COMPOSITION_LAYOUTS, createContentComposition };
export type {
  ContentCompositionLayout,
  ContentCompositionElementRole,
  CreateContentCompositionOptions,
} from "./content-compositions";

export const contentDefinition: SlideTypeDefinition<
  ContentSlideData,
  ContentPlayerPayload,
  ContentAggregate
> = {
  ...contentReadingDefinition,
  defaultData: (options = {}) => contentDataFromGraphic(createContentComposition(
    options.contentLayout ?? "title-content",
    { createId: options.createId },
  )),
};

export const slideDefinitions = {
  ...nonContentSlideDefinitions,
  content: contentDefinition,
} as const;
export type SlideDefinition = (typeof slideDefinitions)[keyof typeof slideDefinitions];

export function getSlideDefinition(
  type: string,
): SlideTypeDefinition<SlideData, unknown, SlideAggregate> | undefined {
  return (slideDefinitions as Record<string, SlideTypeDefinition<SlideData, unknown, SlideAggregate>>)[type];
}
