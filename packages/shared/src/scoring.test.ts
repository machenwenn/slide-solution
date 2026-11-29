import { describe, expect, it } from "vitest";
import {
  QUIZ_BASE_POINTS,
  QUIZ_MAX_SPEED_BONUS,
  computeQuizScore,
} from "./scoring";

const SHOWN_AT = 1_000_000;

describe("computeQuizScore", () => {
  it("wrong answer scores 0", () => {
    expect(
      computeQuizScore({
        isCorrect: false,
        answeredAt: SHOWN_AT + 1000,
        slideShownAt: SHOWN_AT,
        timerSeconds: 30,
      }),
    ).toBe(0);
  });

  it("correct answer at full remaining time scores base + max bonus", () => {
    expect(
      computeQuizScore({
        isCorrect: true,
        answeredAt: SHOWN_AT,
        slideShownAt: SHOWN_AT,
        timerSeconds: 30,
      }),
    ).toBe(QUIZ_BASE_POINTS + QUIZ_MAX_SPEED_BONUS);
  });

  it("speed bonus is linear on remaining time", () => {
    // 15s remaining of 30s -> half bonus
    expect(
      computeQuizScore({
        isCorrect: true,
        answeredAt: SHOWN_AT + 15_000,
        slideShownAt: SHOWN_AT,
        timerSeconds: 30,
      }),
    ).toBe(750);
  });

  it("speed bonus rounds to the nearest integer", () => {
    // 10s remaining of 30s -> 500 + round(500 * 1/3) = 500 + 167 = 667
    expect(
      computeQuizScore({
        isCorrect: true,
        answeredAt: SHOWN_AT + 20_000,
        slideShownAt: SHOWN_AT,
        timerSeconds: 30,
      }),
    ).toBe(667);
  });

  it("answer at the deadline still scores the base", () => {
    expect(
      computeQuizScore({
        isCorrect: true,
        answeredAt: SHOWN_AT + 30_000,
        slideShownAt: SHOWN_AT,
        timerSeconds: 30,
      }),
    ).toBe(QUIZ_BASE_POINTS);
  });

  it("answer after the deadline is clamped to the base", () => {
    expect(
      computeQuizScore({
        isCorrect: true,
        answeredAt: SHOWN_AT + 60_000,
        slideShownAt: SHOWN_AT,
        timerSeconds: 30,
      }),
    ).toBe(QUIZ_BASE_POINTS);
  });

  it("answer timestamped before the slide was shown is clamped to full bonus", () => {
    expect(
      computeQuizScore({
        isCorrect: true,
        answeredAt: SHOWN_AT - 5000,
        slideShownAt: SHOWN_AT,
        timerSeconds: 30,
      }),
    ).toBe(QUIZ_BASE_POINTS + QUIZ_MAX_SPEED_BONUS);
  });

  it("slide without a timer: correct scores base only, wrong scores 0", () => {
    expect(
      computeQuizScore({
        isCorrect: true,
        answeredAt: SHOWN_AT + 123_456,
        slideShownAt: SHOWN_AT,
        timerSeconds: null,
      }),
    ).toBe(QUIZ_BASE_POINTS);
    expect(
      computeQuizScore({
        isCorrect: false,
        answeredAt: SHOWN_AT + 1000,
        slideShownAt: SHOWN_AT,
        timerSeconds: null,
      }),
    ).toBe(0);
  });
});
