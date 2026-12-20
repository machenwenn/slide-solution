import { z } from "zod";
import type { SlideTypeDefinition } from "./types";

const titleField = z.string().trim().max(200).default("");

export const wordCloudSlideDataObject = z.object({
  type: z.literal("wordcloud"),
  title: titleField,
  prompt: z.string().trim().min(1).max(200),
});
export type WordCloudSlideData = z.infer<typeof wordCloudSlideDataObject>;

export const wordCloudPlayerPayloadSchema = z.object({
  words: z
    .array(z.string().trim().min(1).max(30))
    .min(1)
    .max(3),
});
export type WordCloudPlayerPayload = z.infer<typeof wordCloudPlayerPayloadSchema>;

export interface WordCloudEntry {
  word: string;
  count: number;
}

export interface WordCloudAggregate {
  type: "wordcloud",

  entries: WordCloudEntry[];
}

/** Groups words case-insensitively, keeps first-seen casing, sorts by count. */
export function aggregateWordCloud(
  payloads: WordCloudPlayerPayload[],
): WordCloudAggregate {
  const byWord = new Map<string, WordCloudEntry>();
  for (const p of payloads) {
    for (const raw of p.words) {
      const key = raw.toLowerCase();
      const existing = byWord.get(key);
      if (existing) existing.count += 1;
      else byWord.set(key, { word: raw, count: 1 });
    }
  }
  const entries = [...byWord.values()].sort((a, b) => b.count - a.count);
  return { type: "wordcloud", entries };
}

export const wordCloudDefinition: SlideTypeDefinition<
  WordCloudSlideData,
  WordCloudPlayerPayload,
  WordCloudAggregate
> = {
  type: "wordcloud",
  category: "interactive",
  dataSchema: wordCloudSlideDataObject,
  playerPayloadSchema: wordCloudPlayerPayloadSchema,
  aggregate: aggregateWordCloud,
  defaultData: () => ({
    type: "wordcloud",
    title: "",
    prompt: "One word that comes to mind",
  }),
  // Words may be re-submitted until lock; the cloud grows live.
  answerPolicy: "replace",
  liveResults: true,
  revealOnAdvance: false,
  revealsAnswer: false,
};
