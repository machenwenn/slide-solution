import { z } from "zod";

// Polymorphic slide definitions. Authoring data and player payloads are
// validated with Zod here so both sides share one contract; aggregates are
// pure server-side reducers. Render components live in packages/ui.
// See docs/architecture.md §5 and docs/PRD.md §4.

export const SLIDE_TYPES = ["quiz", "content"] as const;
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

export const slideDataSchema = z
  .discriminatedUnion("type", [quizSlideDataObject, contentSlideDataObject])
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

export type SlideAggregate = QuizAggregate | ContentAggregate;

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
};

export type SlideDefinition = (typeof slideDefinitions)[keyof typeof slideDefinitions];
