import { describe, expect, it } from "vitest";
import {
  aggregateOpenText,
  aggregatePoll,
  aggregateQuiz,
  aggregateWordCloud,
  getSlideDefinition,
  parseSlideData,
  pollPlayerPayloadSchema,
  wordCloudPlayerPayloadSchema,
  openTextPlayerPayloadSchema,
  pickSpinnerWinner,
  quizPlayerPayloadSchema,
  slideDefinitions,
  SLIDE_TYPES,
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
    expect(() => parseSlideData({ type: "video", title: "x" })).toThrow();
  });

  it("accepts poll slides (2-8 options, no correct answer)", () => {
    expect(
      parseSlideData({
        type: "poll",
        title: "P",
        question: "Favorite?",
        options: ["a", "b", "c"],
      }).type,
    ).toBe("poll");
    expect(() =>
      parseSlideData({ type: "poll", title: "", question: "q", options: ["a"] }),
    ).toThrow();
    expect(() =>
      parseSlideData({
        type: "poll",
        title: "",
        question: "q",
        options: ["1", "2", "3", "4", "5", "6", "7", "8", "9"],
      }),
    ).toThrow();
  });

  it("accepts wordcloud and opentext slides", () => {
    expect(
      parseSlideData({ type: "wordcloud", title: "", prompt: "One word?" }).type,
    ).toBe("wordcloud");
    expect(
      parseSlideData({ type: "opentext", title: "", prompt: "Why?" }).type,
    ).toBe("opentext");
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

describe("aggregatePoll", () => {
  const data = {
    type: "poll" as const,
    title: "",
    question: "Favorite?",
    options: ["a", "b", "c"],
  };

  it("counts votes without any correct answer", () => {
    const agg = aggregatePoll(
      [{ optionIndex: 2 }, { optionIndex: 2 }, { optionIndex: 0 }],
      data,
    );
    expect(agg).toEqual({ type: "poll", counts: [1, 0, 2], total: 3 });
  });
});

describe("aggregateWordCloud", () => {
  it("groups words case-insensitively and sorts by count desc", () => {
    const agg = aggregateWordCloud([
      { words: ["China", "fast"] },
      { words: ["china"] },
      { words: ["Fast", "fun"] },
    ]);
    expect(agg.type).toBe("wordcloud");
    expect(agg.entries).toEqual([
      { word: "China", count: 2 },
      { word: "fast", count: 2 },
      { word: "fun", count: 1 },
    ]);
  });

  it("handles empty input", () => {
    expect(aggregateWordCloud([]).entries).toEqual([]);
  });
});

describe("aggregateOpenText", () => {
  it("counts submissions", () => {
    expect(aggregateOpenText([{ text: "a" }, { text: "b" }])).toEqual({
      type: "opentext",
      total: 2,
    });
  });
});

describe("player payload schemas", () => {
  it("validates quiz payloads", () => {
    expect(quizPlayerPayloadSchema.parse({ optionIndex: 2 })).toEqual({ optionIndex: 2 });
    expect(() => quizPlayerPayloadSchema.parse({ optionIndex: -1 })).toThrow();
    expect(() => quizPlayerPayloadSchema.parse({ optionIndex: 1.5 })).toThrow();
  });

  it("validates poll payloads", () => {
    expect(pollPlayerPayloadSchema.parse({ optionIndex: 0 })).toEqual({ optionIndex: 0 });
    expect(() => pollPlayerPayloadSchema.parse({})).toThrow();
  });

  it("validates wordcloud payloads (1-3 words, each <= 30 chars)", () => {
    expect(wordCloudPlayerPayloadSchema.parse({ words: ["a", "b"] }).words).toHaveLength(2);
    expect(() => wordCloudPlayerPayloadSchema.parse({ words: [] })).toThrow();
    expect(() =>
      wordCloudPlayerPayloadSchema.parse({ words: ["a", "b", "c", "d"] }),
    ).toThrow();
    expect(() =>
      wordCloudPlayerPayloadSchema.parse({ words: ["x".repeat(31)] }),
    ).toThrow();
  });

  it("validates opentext payloads (1-280 chars)", () => {
    expect(openTextPlayerPayloadSchema.parse({ text: "hello" }).text).toBe("hello");
    expect(() => openTextPlayerPayloadSchema.parse({ text: "" })).toThrow();
    expect(() => openTextPlayerPayloadSchema.parse({ text: "x".repeat(281) })).toThrow();
  });

  it("content slides accept no player payload", () => {
    expect(slideDefinitions.content.playerPayloadSchema).toBeNull();
    expect(slideDefinitions.content.aggregate([], { type: "content", title: "", body: "" })).toEqual({
      type: "content",
    });
  });
});

describe("spinner slide type", () => {
  it("accepts spinner slide data (title only)", () => {
    const parsed = parseSlideData({ type: "spinner", title: "Draw" });
    expect(parsed).toEqual({ type: "spinner", title: "Draw" });
    expect(() => parseSlideData({ type: "spinner" })).not.toThrow(); // title defaults to ""
    // unknown keys are stripped by zod (non-strict objects)
    expect(parseSlideData({ type: "spinner", prompt: "x" })).toEqual({
      type: "spinner",
      title: "",
    });
  });

  it("spinner accepts no player payload (spectators)", () => {
    expect(slideDefinitions.spinner.playerPayloadSchema).toBeNull();
    expect(slideDefinitions.spinner.aggregate([], { type: "spinner", title: "" })).toEqual({
      type: "spinner",
    });
  });

  it("pickSpinnerWinner returns null when nobody is eligible", () => {
    expect(pickSpinnerWinner([], () => 0)).toBeNull();
  });

  it("pickSpinnerWinner uses the injected RNG deterministically", () => {
    const ids = ["a", "b", "c"];
    expect(pickSpinnerWinner(ids, () => 0)).toBe("a");
    expect(pickSpinnerWinner(ids, () => 2)).toBe("c");
    expect(pickSpinnerWinner(ids, (min, max) => {
      expect(min).toBe(0);
      expect(max).toBe(3);
      return 1;
    })).toBe("b");
  });

  it("pickSpinnerWinner clamps an out-of-range RNG value", () => {
    expect(pickSpinnerWinner(["a", "b"], () => 99)).toBe("b");
    expect(pickSpinnerWinner(["a", "b"], () => -5)).toBe("a");
  });
});

describe("slideDefinitions registry (declarative behavioral flags)", () => {
  it("every SLIDE_TYPES entry has a definition and vice versa", () => {
    for (const type of SLIDE_TYPES) {
      expect(getSlideDefinition(type)).toBeDefined();
      expect(slideDefinitions[type].type).toBe(type);
    }
    expect(getSlideDefinition("video")).toBeUndefined();
  });

  it("quiz: once-only answers, no live results, scores on advance, defaults validate", () => {
    const def = slideDefinitions.quiz;
    expect(def.answerPolicy).toBe("once");
    expect(def.liveResults).toBe(false);
    expect(def.revealOnAdvance).toBe(true);
    expect(def.revealsAnswer).toBe(true);
    expect(def.dataSchema.parse(def.defaultData())).toEqual(def.defaultData());
  });

  it("poll/wordcloud/opentext: replaceable answers with live results, no scoring", () => {
    for (const type of ["poll", "wordcloud", "opentext"] as const) {
      const def = slideDefinitions[type];
      expect(def.answerPolicy).toBe("replace");
      expect(def.liveResults).toBe(true);
      expect(def.revealOnAdvance).toBe(false);
      expect(def.revealsAnswer).toBe(false);
      expect(def.playerPayloadSchema).not.toBeNull();
    }
  });

  it("content/spinner: no player input", () => {
    for (const type of ["content", "spinner"] as const) {
      const def = slideDefinitions[type];
      expect(def.answerPolicy).toBe("none");
      expect(def.playerPayloadSchema).toBeNull();
      expect(def.liveResults).toBe(false);
      expect(def.revealOnAdvance).toBe(false);
      expect(def.revealsAnswer).toBe(false);
    }
  });

  it("defaultData of every type parses against its own dataSchema", () => {
    for (const type of SLIDE_TYPES) {
      const def = slideDefinitions[type];
      expect(() => parseSlideData(def.defaultData())).not.toThrow();
    }
  });
});
