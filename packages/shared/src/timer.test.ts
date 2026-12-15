import { describe, expect, it } from "vitest";

import {
  SLIDE_TIMER_MAX_SECONDS,
  SLIDE_TIMER_MIN_SECONDS,
  countdownFraction,
  slideTimerSchema,
} from "./timer";

describe("slideTimerSchema", () => {
  it("rejects a timer below 5 seconds", () => {
    expect(SLIDE_TIMER_MIN_SECONDS).toBe(5);
    expect(slideTimerSchema.safeParse(4).success).toBe(false);
    expect(slideTimerSchema.safeParse(0).success).toBe(false);
    expect(slideTimerSchema.safeParse(-10).success).toBe(false);
  });

  it("accepts the bounds and values in between", () => {
    expect(slideTimerSchema.safeParse(5).success).toBe(true);
    expect(slideTimerSchema.safeParse(10).success).toBe(true);
    expect(slideTimerSchema.safeParse(SLIDE_TIMER_MAX_SECONDS).success).toBe(true);
  });

  it("rejects above 300 seconds and non-integers", () => {
    expect(slideTimerSchema.safeParse(301).success).toBe(false);
    expect(slideTimerSchema.safeParse(5.5).success).toBe(false);
  });

  it("accepts null/undefined (no timer)", () => {
    expect(slideTimerSchema.safeParse(null).success).toBe(true);
    expect(slideTimerSchema.safeParse(undefined).success).toBe(true);
  });
});

describe("countdownFraction", () => {
  it("returns the remaining fraction", () => {
    expect(countdownFraction(5, 10)).toBe(0.5);
    expect(countdownFraction(10, 10)).toBe(1);
  });

  it("clamps to [0, 1]", () => {
    expect(countdownFraction(0, 10)).toBe(0);
    expect(countdownFraction(-3, 10)).toBe(0);
    expect(countdownFraction(15, 10)).toBe(1);
  });

  it("returns 0 when there is no total", () => {
    expect(countdownFraction(5, 0)).toBe(0);
  });
});
