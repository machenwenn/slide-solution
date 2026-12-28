import { describe, expect, it } from "vitest";
import {
  aggregateCorrectOrder,
  aggregateOpenText,
  aggregatePoll,
  aggregatePickAnswer,
  aggregateShortAnswer,
  aggregateTrueFalse,
  aggregateWordCloud,
  correctOrderDisplayPermutation,
  correctOrderPlayerPayloadSchema,
  isAcceptedShortAnswer,
  isCorrectMatchPairs,
  isCorrectOrder,
  isQuizCategory,
  matchPairsAnswerPermutation,
  matchPairsPlayerPayloadSchema,
  aggregateMatchPairs,
  correctIndexesOf,
  parseSlideData,
  selectedIndexesOf,
  type SlideData,
  slideCategory,
  slideDisplayTitle,
  slideHeadingTitle,
  pollPlayerPayloadSchema,
  shortAnswerPlayerPayloadSchema,
  trueFalsePlayerPayloadSchema,
  wordCloudPlayerPayloadSchema,
  openTextPlayerPayloadSchema,
  pickSpinnerWinner,
  pickAnswerPlayerPayloadSchema,
  SLIDE_TYPES,
} from "./slides";
import { getSlideDefinition, slideDefinitions } from "./slides/authoring";

describe("slideDataSchema", () => {
  it("accepts a valid quiz slide", () => {
    const parsed = parseSlideData({
      type: "pickanswer",
      title: "Q1",
      question: "2+2?",
      options: ["3", "4"],
      correctIndex: 1,
    });
    expect(parsed.type).toBe("pickanswer");
  });

  it("rejects a correctIndex outside the options", () => {
    expect(() =>
      parseSlideData({
        type: "pickanswer",
        title: "",
        question: "2+2?",
        options: ["3", "4"],
        correctIndex: 2,
      }),
    ).toThrow();
  });

  it("accepts multi-correct data with correctIndexes only", () => {
    const parsed = parseSlideData({
      type: "pickanswer",
      title: "",
      question: "Pick all even",
      options: ["1", "2", "3", "4"],
      correctIndexes: [1, 3],
    });
    if (parsed.type !== "pickanswer") throw new Error("expected pickanswer");
    expect(correctIndexesOf(parsed)).toEqual([1, 3]);
  });

  it("accepts data carrying both legacy and new fields (new wins)", () => {
    const parsed = parseSlideData({
      type: "pickanswer",
      title: "",
      question: "q",
      options: ["a", "b"],
      correctIndex: 0,
      correctIndexes: [1],
    });
    if (parsed.type !== "pickanswer") throw new Error("expected pickanswer");
    expect(correctIndexesOf(parsed)).toEqual([1]);
  });

  it("rejects empty correctIndexes and out-of-range correctIndexes", () => {
    const base = { type: "pickanswer", title: "", question: "q", options: ["a", "b"] };
    expect(() => parseSlideData({ ...base, correctIndexes: [] })).toThrow();
    expect(() => parseSlideData({ ...base, correctIndexes: [0, 5] })).toThrow();
    // Legacy-only data with no correct answer at all is rejected too.
    expect(() => parseSlideData({ ...base })).toThrow();
  });

  it("normalizes legacy and multi payloads via selectedIndexesOf", () => {
    expect(selectedIndexesOf({ optionIndex: 2 })).toEqual([2]);
    expect(selectedIndexesOf({ optionIndexes: [2, 0, 2] })).toEqual([2, 0]);
    expect(selectedIndexesOf({ optionIndex: 1, optionIndexes: [3] })).toEqual([3]);
    expect(pickAnswerPlayerPayloadSchema.safeParse({ optionIndexes: [0, 1] }).success).toBe(true);
    expect(pickAnswerPlayerPayloadSchema.safeParse({}).success).toBe(false);
  });

  it("rejects quiz slides with fewer than 2 or more than 4 options", () => {
    const base = { type: "pickanswer", title: "", question: "q", correctIndex: 0 };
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

describe("aggregatePickAnswer", () => {
  const data = {
    type: "pickanswer" as const,
    title: "",
    question: "2+2?",
    options: ["3", "4", "5"],
    correctIndex: 1,
  };

  it("counts votes per option", () => {
    const agg = aggregatePickAnswer(
      [
        { optionIndex: 0 },
        { optionIndex: 1 },
        { optionIndex: 1 },
        { optionIndex: 2 },
      ],
      data,
    );
    expect(agg).toEqual({
      type: "pickanswer",
      counts: [1, 2, 1],
      total: 4,
      correctIndex: 1,
      correctIndexes: [1],
    });
  });

  it("counts each selected option of multi-selection payloads", () => {
    const multi = {
      type: "pickanswer" as const,
      title: "",
      question: "2+2?",
      options: ["3", "4", "5"],
      correctIndexes: [1, 2],
    };
    const agg = aggregatePickAnswer(
      [
        { optionIndexes: [1, 2] },
        { optionIndexes: [2] },
        { optionIndex: 0 },
      ],
      multi,
    );
    expect(agg.counts).toEqual([1, 1, 2]);
    expect(agg.total).toBe(3);
    expect(agg.correctIndexes).toEqual([1, 2]);
    expect(agg.correctIndex).toBe(1);
  });

  it("ignores out-of-range option indexes", () => {
    const agg = aggregatePickAnswer([{ optionIndex: 99 }, { optionIndex: 0 }], data);
    expect(agg.counts).toEqual([1, 0, 0]);
    expect(agg.total).toBe(2);
  });

  it("handles zero submissions", () => {
    const agg = aggregatePickAnswer([], data);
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
    expect(pickAnswerPlayerPayloadSchema.parse({ optionIndex: 2 })).toEqual({ optionIndex: 2 });
    expect(() => pickAnswerPlayerPayloadSchema.parse({ optionIndex: -1 })).toThrow();
    expect(() => pickAnswerPlayerPayloadSchema.parse({ optionIndex: 1.5 })).toThrow();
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

  it("every type declares a valid category; quiz category = scored question types", () => {
    const quizTypes: string[] = [];
    for (const type of SLIDE_TYPES) {
      const category = slideCategory(type);
      expect(["quiz", "content", "interactive"]).toContain(category);
      if (category === "quiz") quizTypes.push(type);
    }
    expect(quizTypes.sort()).toEqual(["correctorder", "matchpairs", "pickanswer", "shortanswer", "truefalse"]);
    expect(isQuizCategory("pickanswer")).toBe(true);
    expect(isQuizCategory("poll")).toBe(false);
    expect(isQuizCategory("video")).toBe(false);
    expect(slideCategory("content")).toBe("content");
  });

  it("slideDisplayTitle falls back to question/prompt/body/type, never empty", () => {
    expect(
      slideDisplayTitle({ type: "pickanswer", title: "", question: "2+2?", options: ["3", "4"], correctIndex: 1 }),
    ).toBe("2+2?");
    // Legacy title on a quiz slide (kept in DB by the rename migration) is
    // ignored at display time: the question is the label.
    expect(slideDisplayTitle({ type: "pickanswer", title: "My title", question: "2+2?", options: ["3", "4"], correctIndex: 1 })).toBe("2+2?");
    expect(slideDisplayTitle({ type: "wordcloud", title: "", prompt: "One word?" })).toBe("One word?");
    expect(slideDisplayTitle({ type: "content", title: "", body: "line1\nline2" })).toBe("line1");
    expect(slideDisplayTitle({ type: "spinner", title: "" })).toBe("spinner");
    expect(
      slideDisplayTitle({ type: "truefalse", title: "", question: "Sky?", correctAnswer: true }),
    ).toBe("Sky?");
  });

  it("slideHeadingTitle ignores legacy titles on quiz slides, keeps them elsewhere", () => {
    const quiz: SlideData = { type: "pickanswer", title: "Legacy", question: "Q?", options: ["a", "b"], correctIndex: 0 };
    expect(slideHeadingTitle(quiz, "fallback")).toBe("fallback"); // player heading
    expect(slideHeadingTitle(quiz, "Q?")).toBe("Q?"); // projector heading falls back to the question
    expect(slideHeadingTitle({ ...quiz, title: "" }, "Q?")).toBe("Q?");
    expect(slideHeadingTitle({ type: "content", title: "Hello", body: "" }, "fb")).toBe("Hello");
    expect(slideDisplayTitle({ type: "content", title: "Hello", body: "x" })).toBe("Hello");
  });

  it("quiz: once-only answers, no live results, scores on advance, defaults validate", () => {
    const def = slideDefinitions.pickanswer;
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

describe("truefalse slide type", () => {
  const data = {
    type: "truefalse" as const,
    title: "TF",
    question: "The sky is blue?",
    correctAnswer: true,
  };

  it("accepts valid data and rejects a missing/invalid correctAnswer", () => {
    expect(parseSlideData(data).type).toBe("truefalse");
    expect(() =>
      parseSlideData({ type: "truefalse", title: "", question: "q" }),
    ).toThrow();
    expect(() =>
      parseSlideData({ type: "truefalse", title: "", question: "q", correctAnswer: "yes" }),
    ).toThrow();
  });

  it("validates the player payload (boolean answer)", () => {
    expect(trueFalsePlayerPayloadSchema.parse({ answer: false })).toEqual({ answer: false });
    expect(() => trueFalsePlayerPayloadSchema.parse({ answer: "true" })).toThrow();
    expect(() => trueFalsePlayerPayloadSchema.parse({})).toThrow();
  });

  it("aggregate counts true/false and carries the correct answer", () => {
    const agg = aggregateTrueFalse([{ answer: true }, { answer: false }, { answer: true }], data);
    expect(agg).toEqual({ type: "truefalse", trueCount: 2, falseCount: 1, total: 3, correctAnswer: true });
  });

  it("flags: once-only answers, results on advance, revealable; mask hides correctAnswer pre-reveal", () => {
    const def = slideDefinitions.truefalse;
    expect(def.answerPolicy).toBe("once");
    expect(def.liveResults).toBe(false);
    expect(def.revealOnAdvance).toBe(true);
    expect(def.revealsAnswer).toBe(true);
    const masked = def.mask?.(data, "show") as Record<string, unknown>;
    expect("correctAnswer" in masked).toBe(false);
    expect(masked.question).toBe(data.question);
    const revealed = def.mask?.(data, "reveal") as Record<string, unknown>;
    expect(revealed.correctAnswer).toBe(true);
  });
});

describe("shortanswer slide type", () => {
  const data = {
    type: "shortanswer" as const,
    title: "SA",
    question: "Capital of France?",
    acceptedAnswers: ["Paris", "paris "],
  };

  it("accepts 1-20 accepted answers and rejects bounds violations", () => {
    expect(parseSlideData(data).type).toBe("shortanswer");
    expect(() =>
      parseSlideData({ type: "shortanswer", title: "", question: "q", acceptedAnswers: [] }),
    ).toThrow();
    expect(() =>
      parseSlideData({
        type: "shortanswer",
        title: "",
        question: "q",
        acceptedAnswers: Array.from({ length: 21 }, (_, i) => `a${i}`),
      }),
    ).toThrow();
    expect(() =>
      parseSlideData({ type: "shortanswer", title: "", question: "q", acceptedAnswers: ["  "] }),
    ).toThrow();
  });

  it("validates the player payload (1-100 chars)", () => {
    expect(shortAnswerPlayerPayloadSchema.parse({ text: "Paris" }).text).toBe("Paris");
    expect(() => shortAnswerPlayerPayloadSchema.parse({ text: "" })).toThrow();
    expect(() => shortAnswerPlayerPayloadSchema.parse({ text: "x".repeat(101) })).toThrow();
  });

  it("isAcceptedShortAnswer matches case-insensitively, trimmed, whitespace-collapsed", () => {
    expect(isAcceptedShortAnswer("Paris", data.acceptedAnswers)).toBe(true);
    expect(isAcceptedShortAnswer("  PARIS ", data.acceptedAnswers)).toBe(true);
    expect(isAcceptedShortAnswer("paris", data.acceptedAnswers)).toBe(true);
    expect(isAcceptedShortAnswer("Lyon", data.acceptedAnswers)).toBe(false);
    expect(isAcceptedShortAnswer("New   York", ["new york"])).toBe(true);
  });

  it("aggregate counts correct submissions", () => {
    const agg = aggregateShortAnswer(
      [{ text: "Paris" }, { text: "Lyon" }, { text: "PARIS" }],
      data,
    );
    expect(agg).toEqual({ type: "shortanswer", total: 3, correctCount: 2 });
  });

  it("flags: once-only, revealable; mask hides acceptedAnswers until reveal", () => {
    const def = slideDefinitions.shortanswer;
    expect(def.answerPolicy).toBe("once");
    expect(def.revealOnAdvance).toBe(true);
    expect(def.revealsAnswer).toBe(true);
    const masked = def.mask?.(data, "show") as Record<string, unknown>;
    expect("acceptedAnswers" in masked).toBe(false);
    const revealed = def.mask?.(data, "leaderboard") as Record<string, unknown>;
    expect(revealed.acceptedAnswers).toEqual(data.acceptedAnswers);
  });
});

describe("correctorder slide type", () => {
  const data = {
    type: "correctorder" as const,
    title: "CO",
    question: "Order the steps",
    statements: ["first", "second", "third"],
  };

  it("accepts 2-10 statements and rejects bounds violations", () => {
    expect(parseSlideData(data).type).toBe("correctorder");
    expect(() =>
      parseSlideData({ type: "correctorder", title: "", question: "q", statements: ["only"] }),
    ).toThrow();
    expect(() =>
      parseSlideData({
        type: "correctorder",
        title: "",
        question: "q",
        statements: Array.from({ length: 11 }, (_, i) => `s${i}`),
      }),
    ).toThrow();
  });

  it("validates the player payload (no duplicate indexes)", () => {
    expect(correctOrderPlayerPayloadSchema.parse({ order: [2, 0, 1] }).order).toEqual([2, 0, 1]);
    expect(() => correctOrderPlayerPayloadSchema.parse({ order: [0, 0, 1] })).toThrow();
    expect(() => correctOrderPlayerPayloadSchema.parse({ order: [-1, 1] })).toThrow();
    expect(() => correctOrderPlayerPayloadSchema.parse({})).toThrow();
  });

  it("display permutation is deterministic, a real permutation, never the identity for n>=2", () => {
    for (const n of [2, 3, 5, 10]) {
      const perm = correctOrderDisplayPermutation(n);
      expect([...perm].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
      expect(perm).toEqual(correctOrderDisplayPermutation(n));
      expect(perm.some((v, i) => v !== i)).toBe(true);
    }
  });

  it("isCorrectOrder accepts exactly the arrangement reproducing the configured order", () => {
    const n = data.statements.length;
    const perm = correctOrderDisplayPermutation(n);
    // order[k] = display index whose configured index is k (inverse permutation)
    const correctOrder = perm.map((_, k) => perm.indexOf(k));
    expect(isCorrectOrder(correctOrder, n)).toBe(true);
    // the raw identity is NOT correct pre-reveal (the display is shuffled)
    expect(isCorrectOrder([0, 1, 2], n)).toBe(false);
    // wrong arrangement
    const wrong = [...correctOrder];
    [wrong[0], wrong[1]] = [wrong[1] as number, wrong[0] as number];
    expect(isCorrectOrder(wrong, n)).toBe(false);
    // invalid permutations are incorrect, not crashes
    expect(isCorrectOrder([0, 1], n)).toBe(false);
    expect(isCorrectOrder([0, 1, 1], n)).toBe(false);
    expect(isCorrectOrder([0, 1, 99], n)).toBe(false);
  });

  it("aggregate counts correct orders and exposes the configured order", () => {
    const n = data.statements.length;
    const perm = correctOrderDisplayPermutation(n);
    const correctOrder = perm.map((_, k) => perm.indexOf(k));
    const agg = aggregateCorrectOrder(
      [{ order: correctOrder }, { order: [0, 1, 2] }, { order: correctOrder }],
      data,
    );
    expect(agg).toEqual({ type: "correctorder", total: 3, correctCount: 2, correctOrder: [0, 1, 2] });
  });

  it("flags: once-only, revealable; mask shuffles statements pre-reveal, original at reveal", () => {
    const def = slideDefinitions.correctorder;
    expect(def.answerPolicy).toBe("once");
    expect(def.revealOnAdvance).toBe(true);
    expect(def.revealsAnswer).toBe(true);
    const masked = def.mask?.(data, "show") as { statements: string[] };
    // same statements, but not in the configured (answer) order
    expect([...masked.statements].sort()).toEqual([...data.statements].sort());
    expect(masked.statements).not.toEqual(data.statements);
    const revealed = def.mask?.(data, "reveal") as { statements: string[] };
    expect(revealed.statements).toEqual(data.statements);
  });
});

describe("matchpairs slide type", () => {
  const data = {
    type: "matchpairs" as const,
    title: "MP",
    question: "Match them",
    pairs: [
      { prompt: "France", answer: "Paris" },
      { prompt: "Japan", answer: "Tokyo" },
      { prompt: "Italy", answer: "Rome" },
    ],
  };

  it("accepts 2-10 pairs and rejects bounds violations", () => {
    expect(parseSlideData(data).type).toBe("matchpairs");
    expect(() =>
      parseSlideData({ type: "matchpairs", title: "", question: "q", pairs: [{ prompt: "a", answer: "b" }] }),
    ).toThrow();
    expect(() =>
      parseSlideData({
        type: "matchpairs",
        title: "",
        question: "q",
        pairs: Array.from({ length: 11 }, (_, i) => ({ prompt: `p${i}`, answer: `a${i}` })),
      }),
    ).toThrow();
    expect(() =>
      parseSlideData({ type: "matchpairs", title: "", question: "q", pairs: [{ prompt: "", answer: "b" }, { prompt: "p", answer: "a" }] }),
    ).toThrow();
  });

  it("validates the player payload (non-negative int matches)", () => {
    expect(matchPairsPlayerPayloadSchema.parse({ matches: [2, 0, 1] }).matches).toEqual([2, 0, 1]);
    expect(() => matchPairsPlayerPayloadSchema.parse({ matches: [-1, 0] })).toThrow();
    expect(() => matchPairsPlayerPayloadSchema.parse({ matches: [] })).toThrow();
    expect(() => matchPairsPlayerPayloadSchema.parse({})).toThrow();
  });

  it("answer permutation is deterministic, a real permutation, never the identity for n>=2", () => {
    for (const n of [2, 3, 10]) {
      const perm = matchPairsAnswerPermutation(n);
      expect([...perm].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
      expect(perm).toEqual(matchPairsAnswerPermutation(n));
      expect(perm.some((v, i) => v !== i)).toBe(true);
    }
  });

  it("isCorrectMatchPairs accepts exactly the correct matching", () => {
    const n = data.pairs.length;
    const perm = matchPairsAnswerPermutation(n);
    // masked answer i belongs to pair perm[i]: dropping it on prompt perm[i] is correct
    const correct = perm.map((p) => p);
    expect(isCorrectMatchPairs(correct, n)).toBe(true);
    // identity is not correct (the served list is shuffled)
    expect(isCorrectMatchPairs([0, 1, 2], n)).toBe(false);
    // one wrong placement
    const wrong = [...correct];
    [wrong[0], wrong[1]] = [wrong[1] as number, wrong[0] as number];
    expect(isCorrectMatchPairs(wrong, n)).toBe(false);
    // malformed payloads are incorrect, not crashes
    expect(isCorrectMatchPairs([0, 1], n)).toBe(false);
    expect(isCorrectMatchPairs([0, 0, 2], n)).toBe(false);
    expect(isCorrectMatchPairs([0, 1, 99], n)).toBe(false);
  });

  it("aggregate counts fully-correct players and per-pair matches", () => {
    const n = data.pairs.length;
    const perm = matchPairsAnswerPermutation(n);
    const correct = perm.map((p) => p);
    const agg = aggregateMatchPairs([{ matches: correct }, { matches: [0, 1, 2] }, { matches: correct }], data);
    expect(agg.type).toBe("matchpairs");
    expect(agg.total).toBe(3);
    expect(agg.correctCount).toBe(2);
    expect(agg.pairCounts).toEqual([2, 2, 2]);
  });

  it("flags: quiz category, once-only, revealable; mask splits prompts/answers pre-reveal, pairs at reveal", () => {
    const def = slideDefinitions.matchpairs;
    expect(def.category).toBe("quiz");
    expect(def.answerPolicy).toBe("once");
    expect(def.revealOnAdvance).toBe(true);
    expect(def.revealsAnswer).toBe(true);
    const masked = def.mask?.(data, "show") as { prompts: string[]; answers: string[] };
    expect(masked.prompts).toEqual(data.pairs.map((p) => p.prompt));
    // same answers, but shuffled: the alignment is not recoverable from the payload
    expect([...masked.answers].sort()).toEqual(data.pairs.map((p) => p.answer).sort());
    expect(masked.answers).not.toEqual(data.pairs.map((p) => p.answer));
    expect("pairs" in masked).toBe(false);
    const revealed = def.mask?.(data, "reveal") as { pairs: unknown };
    expect(revealed.pairs).toEqual(data.pairs);
  });
});
