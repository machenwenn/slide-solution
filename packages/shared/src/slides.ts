import { z } from "zod";

// Polymorphic slide definitions. Authoring data and player payloads are
// validated with Zod here so both sides share one contract; aggregates are
// pure server-side reducers. Render components live in apps/web pages.
// See docs/architecture.md §5 and docs/PRD.md §4.

export const SLIDE_TYPES = [
  "quiz",
  "content",
  "poll",
  "wordcloud",
  "opentext",
] as const;
export type SlideTypeName = (typeof SLIDE_TYPES)[number];

const titleField = z.string().trim().max(200).default("");

export const quizSlideDataObject = z.object({
  type: z.literal("quiz"),
  title: titleField,
  question: z.string().trim().min(1).max(500),
  options: z.array(z.string().trim().min(1).max(200)).min(2).max(4),
  correctIndex: z.number().int().min(0),
});
export type QuizSlideData = z.infer<typeof quizSlideDataObject>;

export const contentSlideDataObject = z.object({
  type: z.literal("content"),
  title: titleField,
  body: z.string().max(5000).default(""),
});
export type ContentSlideData = z.infer<typeof contentSlideDataObject>;

export const pollSlideDataObject = z.object({
  type: z.literal("poll"),
  title: titleField,
  question: z.string().trim().min(1).max(500),
  options: z.array(z.string().trim().min(1).max(200)).min(2).max(8),
});
export type PollSlideData = z.infer<typeof pollSlideDataObject>;

export const wordCloudSlideDataObject = z.object({
  type: z.literal("wordcloud"),
  title: titleField,
  prompt: z.string().trim().min(1).max(200),
});
export type WordCloudSlideData = z.infer<typeof wordCloudSlideDataObject>;

export const openTextSlideDataObject = z.object({
  type: z.literal("opentext"),
  title: titleField,
  prompt: z.string().trim().min(1).max(500),
});
export type OpenTextSlideData = z.infer<typeof openTextSlideDataObject>;

export const slideDataSchema = z
  .discriminatedUnion("type", [
    quizSlideDataObject,
    contentSlideDataObject,
    pollSlideDataObject,
    wordCloudSlideDataObject,
    openTextSlideDataObject,
  ])
  .superRefine((data, ctx) => {
    if (data.type === "quiz" && data.correctIndex >= data.options.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["correctIndex"],
        message: "correctIndex must reference an existing option",
      });
    }
  });
export type SlideData = z.infer<typeof slideDataSchema>;

export function parseSlideData(input: unknown): SlideData {
  return slideDataSchema.parse(input);
}

// ---- Player payloads (what participants submit) ----

export const quizPlayerPayloadSchema = z.object({
  optionIndex: z.number().int().min(0),
});
export type QuizPlayerPayload = z.infer<typeof quizPlayerPayloadSchema>;

export const pollPlayerPayloadSchema = z.object({
  optionIndex: z.number().int().min(0),
});
export type PollPlayerPayload = z.infer<typeof pollPlayerPayloadSchema>;

export const wordCloudPlayerPayloadSchema = z.object({
  words: z
    .array(z.string().trim().min(1).max(30))
    .min(1)
    .max(3),
});
export type WordCloudPlayerPayload = z.infer<typeof wordCloudPlayerPayloadSchema>;

export const openTextPlayerPayloadSchema = z.object({
  text: z.string().trim().min(1).max(280),
});
export type OpenTextPlayerPayload = z.infer<typeof openTextPlayerPayloadSchema>;

export type ContentPlayerPayload = null;

// ---- Aggregates (server-side reducers, pure) ----

export interface QuizAggregate {
  type: "quiz";
  counts: number[];
  total: number;
  correctIndex: number;
}

export interface ContentAggregate {
  type: "content";
}

export interface PollAggregate {
  type: "poll";
  counts: number[];
  total: number;
}

export interface WordCloudEntry {
  word: string;
  count: number;
}

export interface WordCloudAggregate {
  type: "wordcloud";
  entries: WordCloudEntry[];
}

export interface OpenTextAggregate {
  type: "opentext";
  total: number;
}

export type SlideAggregate =
  | QuizAggregate
  | ContentAggregate
  | PollAggregate
  | WordCloudAggregate
  | OpenTextAggregate;

export function aggregateQuiz(
  payloads: QuizPlayerPayload[],
  data: QuizSlideData,
): QuizAggregate {
  const counts = data.options.map(() => 0);
  for (const p of payloads) {
    const idx = p.optionIndex;
    if (idx >= 0 && idx < counts.length) {
      counts[idx] = (counts[idx] ?? 0) + 1;
    }
  }
  return { type: "quiz", counts, total: payloads.length, correctIndex: data.correctIndex };
}

export function aggregateContent(): ContentAggregate {
  return { type: "content" };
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

export function aggregateOpenText(
  payloads: OpenTextPlayerPayload[],
): OpenTextAggregate {
  return { type: "opentext", total: payloads.length };
}

export const slideDefinitions = {
  quiz: {
    type: "quiz" as const,
    dataSchema: quizSlideDataObject,
    playerPayloadSchema: quizPlayerPayloadSchema,
    aggregate: aggregateQuiz,
  },
  content: {
    type: "content" as const,
    dataSchema: contentSlideDataObject,
    playerPayloadSchema: null,
    aggregate: (_payloads: never[], _data: ContentSlideData): ContentAggregate =>
      aggregateContent(),
  },
  poll: {
    type: "poll" as const,
    dataSchema: pollSlideDataObject,
    playerPayloadSchema: pollPlayerPayloadSchema,
    aggregate: aggregatePoll,
  },
  wordcloud: {
    type: "wordcloud" as const,
    dataSchema: wordCloudSlideDataObject,
    playerPayloadSchema: wordCloudPlayerPayloadSchema,
    aggregate: aggregateWordCloud,
  },
  opentext: {
    type: "opentext" as const,
    dataSchema: openTextSlideDataObject,
    playerPayloadSchema: openTextPlayerPayloadSchema,
    aggregate: aggregateOpenText,
  },
};

export type SlideDefinition = (typeof slideDefinitions)[keyof typeof slideDefinitions];
