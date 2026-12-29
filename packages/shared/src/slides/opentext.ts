import { z } from "zod";
import { opaqueIdSchema } from "../protocol/input-limits";
import type { SlideTypeDefinition } from "./types";

const titleField = z.string().trim().max(200).default("");

export const openTextSlideDataObject = z.object({
  type: z.literal("opentext"),
  title: titleField,
  prompt: z.string().trim().min(1).max(500),
});
export type OpenTextSlideData = z.infer<typeof openTextSlideDataObject>;

export const openTextPlayerPayloadSchema = z.object({
  text: z.string().trim().min(1).max(280),
});
export type OpenTextPlayerPayload = z.infer<typeof openTextPlayerPayloadSchema>;

export interface OpenTextAggregate {
  type: "opentext",

  total: number;
}

export function aggregateOpenText(
  payloads: OpenTextPlayerPayload[],
): OpenTextAggregate {
  return { type: "opentext", total: payloads.length };
}

/** One answer on the open-text wall, as broadcast in ResultsPayload.extras.answers. */
export interface OpenTextAnswerView {
  id: string;
  displayName: string;
  text: string;
  receivedAt: number;
  highlighted: boolean;
}

/** Payload of the host action "highlight" (host picks an answer to spotlight). */
export const highlightActionSchema = z.object({
  answerId: opaqueIdSchema,
});
export type HighlightActionPayload = z.infer<typeof highlightActionSchema>;

export const openTextDefinition: SlideTypeDefinition<
  OpenTextSlideData,
  OpenTextPlayerPayload,
  OpenTextAggregate
> = {
  type: "opentext",
  category: "interactive",
  dataSchema: openTextSlideDataObject,
  playerPayloadSchema: openTextPlayerPayloadSchema,
  aggregate: aggregateOpenText,
  defaultData: () => ({ type: "opentext", title: "", prompt: "Your answer" }),
  // Answers may be replaced until lock; the wall updates live.
  answerPolicy: "replace",
  liveResults: true,
  revealOnAdvance: false,
  revealsAnswer: false,
};
