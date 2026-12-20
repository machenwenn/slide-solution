import { z } from "zod";
import type { SlideTypeDefinition } from "./types";

const titleField = z.string().trim().max(200).default("");

export const contentSlideDataObject = z.object({
  type: z.literal("content"),
  title: titleField,
  body: z.string().max(5000).default(""),
});
export type ContentSlideData = z.infer<typeof contentSlideDataObject>;

export type ContentPlayerPayload = null;

export interface ContentAggregate {
  type: "content",

}

export function aggregateContent(): ContentAggregate {
  return { type: "content" };
}

export const contentDefinition: SlideTypeDefinition<
  ContentSlideData,
  ContentPlayerPayload,
  ContentAggregate
> = {
  type: "content",
  category: "content",
  dataSchema: contentSlideDataObject,
  playerPayloadSchema: null,
  aggregate: () => aggregateContent(),
  defaultData: () => ({ type: "content", title: "", body: "" }),
  answerPolicy: "none",
  liveResults: false,
  revealOnAdvance: false,
  revealsAnswer: false,
};
