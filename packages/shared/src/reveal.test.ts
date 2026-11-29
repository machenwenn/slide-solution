import { describe, expect, it } from "vitest";
import { computeQuizReveal } from "./reveal";
import type { QuizSlideData } from "./slides";

const SHOWN_AT = 1_000_000;

const quiz: QuizSlideData = {
  type: "quiz",
  title: "Q",
  question: "2+2?",
  options: ["3", "4"],
  correctIndex: 1,
};

describe("computeQuizReveal", () => {
  it("scores correct answers with speed bonus and aggregates counts", () => {
    const reveal = computeQuizReveal({
      answers: [
        { participantId: "p1", optionIndex: 1, receivedAt: SHOWN_AT + 5_000 }, // 25s left of 30s
        { participantId: "p2", optionIndex: 1, receivedAt: SHOWN_AT + 30_000 }, // deadline
        { participantId: "p3", optionIndex: 0, receivedAt: SHOWN_AT + 1_000 }, // wrong
      ],
      data: quiz,
      slideShownAt: SHOWN_AT,
      timerSeconds: 30,
    });
    expect(reveal.points["p1"]).toBe(500 + Math.round(500 * (25_000 / 30_000))); // 917
    expect(reveal.points["p2"]).toBe(500);
    expect(reveal.points["p3"]).toBe(0);
    expect(reveal.aggregate.counts).toEqual([1, 2]);
    expect(reveal.aggregate.total).toBe(3);
    expect(reveal.aggregate.correctIndex).toBe(1);
  });

  it("untimed quiz: correct = base only", () => {
    const reveal = computeQuizReveal({
      answers: [{ participantId: "p1", optionIndex: 1, receivedAt: SHOWN_AT + 999_999 }],
      data: quiz,
      slideShownAt: SHOWN_AT,
      timerSeconds: null,
    });
    expect(reveal.points["p1"]).toBe(500);
  });

  it("no answers: zero counts and empty points", () => {
    const reveal = computeQuizReveal({
      answers: [],
      data: quiz,
      slideShownAt: SHOWN_AT,
      timerSeconds: 30,
    });
    expect(reveal.aggregate.counts).toEqual([0, 0]);
    expect(reveal.points).toEqual({});
  });
});
