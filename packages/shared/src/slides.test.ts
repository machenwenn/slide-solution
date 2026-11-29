import { describe, expect, it } from "vitest";
import {
  aggregateQuiz,
  parseSlideData,
  quizPlayerPayloadSchema,
  slideDefinitions,
} from "./slides";

describe("slideDataSchema", () => {
  it("accepts a valid quiz slide", () => {
    const parsed = parseSlideData({
      type: "quiz",
      title: "Q1",
      question: "2+2?",
      options: ["3", "4"],
      correctIndex: 1,
    });
    expect(parsed.type).toBe("quiz");
  });

  it("rejects a correctIndex outside the options", () => {
    expect(() =>
      parseSlideData({
        type: "quiz",
        title: "",
        question: "2+2?",
        options: ["3", "4"],
        correctIndex: 2,
      }),
    ).toThrow();
  });

  it("rejects quiz slides with fewer than 2 or more than 4 options", () => {
    const base = { type: "quiz", title: "", question: "q", correctIndex: 0 };
    expect(() => parseSlideData({ ...base, options: ["a"] })).toThrow();
    expect(() =>
      parseSlideData({ ...base, options: ["a", "b", "c", "d", "e"] }),
    ).toThrow();
  });

  it("accepts a valid content slide and rejects unknown types", () => {
    expect(parseSlideData({ type: "content", title: "Intro", body: "hi" }).type).toBe(
      "content",
    );
    expect(() => parseSlideData({ type: "poll", title: "x" })).toThrow();
  });
});

describe("aggregateQuiz", () => {
  const data = {
    type: "quiz" as const,
    title: "",
    question: "2+2?",
    options: ["3", "4", "5"],
    correctIndex: 1,
  };

  it("counts votes per option", () => {
    const agg = aggregateQuiz(
      [
        { optionIndex: 0 },
        { optionIndex: 1 },
        { optionIndex: 1 },
        { optionIndex: 2 },
      ],
      data,
    );
    expect(agg).toEqual({ type: "quiz", counts: [1, 2, 1], total: 4, correctIndex: 1 });
  });

  it("ignores out-of-range option indexes", () => {
    const agg = aggregateQuiz([{ optionIndex: 99 }, { optionIndex: 0 }], data);
    expect(agg.counts).toEqual([1, 0, 0]);
    expect(agg.total).toBe(2);
  });

  it("handles zero submissions", () => {
    const agg = aggregateQuiz([], data);
    expect(agg.counts).toEqual([0, 0, 0]);
    expect(agg.total).toBe(0);
  });
});

describe("player payload schemas", () => {
  it("validates quiz payloads", () => {
    expect(quizPlayerPayloadSchema.parse({ optionIndex: 2 })).toEqual({ optionIndex: 2 });
    expect(() => quizPlayerPayloadSchema.parse({ optionIndex: -1 })).toThrow();
    expect(() => quizPlayerPayloadSchema.parse({ optionIndex: 1.5 })).toThrow();
  });

  it("content slides accept no player payload", () => {
    expect(slideDefinitions.content.playerPayloadSchema).toBeNull();
    expect(slideDefinitions.content.aggregate([], { type: "content", title: "", body: "" })).toEqual({
      type: "content",
    });
  });
});
