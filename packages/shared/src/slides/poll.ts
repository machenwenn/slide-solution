import { z } from "zod";
import type { SlideTypeDefinition } from "./types";

const titleField = z.string().trim().max(200).default("");

export const pollSlideDataObject = z.object({
  type: z.literal("poll"),
  title: titleField,
  question: z.string().trim().min(1).max(500),
  options: z.array(z.string().trim().min(1).max(200)).min(2).max(8),
});
export type PollSlideData = z.infer<typeof pollSlideDataObject>;

export const pollPlayerPayloadSchema = z.object({
  optionIndex: z.number().int().min(0),
});
export type PollPlayerPayload = z.infer<typeof pollPlayerPayloadSchema>;

export interface PollAggregate {
  type: "poll",

  counts: number[];
  total: number;
}

export function aggregatePoll(
  payloads: PollPlayerPayload[],
  data: PollSlideData,
): PollAggregate {
  const counts = data.options.map(() => 0);
  for (const p of payloads) {
    const idx = p.optionIndex;
    if (idx >= 0 && idx < counts.length) {
      counts[idx] = (counts[idx] ?? 0) + 1;
    }
  }
  return { type: "poll", counts, total: payloads.length };
}

export const pollDefinition: SlideTypeDefinition<
  PollSlideData,
  PollPlayerPayload,
  PollAggregate
> = {
  type: "poll",
  category: "interactive",
  dataSchema: pollSlideDataObject,
  playerPayloadSchema: pollPlayerPayloadSchema,
  aggregate: aggregatePoll,
  defaultData: () => ({
    type: "poll",
    title: "",
    question: "New poll question",
    options: ["Option 1", "Option 2"],
  }),
  // No scoring; votes may be changed until the slide locks; bars update live.
  answerPolicy: "replace",
  liveResults: true,
  revealOnAdvance: false,
  revealsAnswer: false,
};
