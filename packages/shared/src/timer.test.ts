import { describe, expect, it } from "vitest";

import {
  SLIDE_TIMER_MAX_SECONDS,
  SLIDE_TIMER_MIN_SECONDS,
  effectiveSlideTimer,
  hasSlideTimer,
  slideTimerSchema,
} from "./timer";

// The timer bound is a server-enforced rule (ADR 0004), so the shared schema
// is unit-tested here. The countdown bar fraction is pure UI and not tested.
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

  it("rejects missing durations", () => {
    expect(slideTimerSchema.safeParse(null).success).toBe(false);
    expect(slideTimerSchema.safeParse(undefined).success).toBe(false);
  });
});

describe("effectiveSlideTimer", () => {
  it.each(["pickanswer", "poll", "wordcloud", "opentext"])("normalizes %s", (type) => {
    expect(effectiveSlideTimer(type, null)).toBe(10);
    expect(effectiveSlideTimer(type, 4)).toBe(10);
    expect(effectiveSlideTimer(type, 5)).toBe(5);
    expect(effectiveSlideTimer(type, 300)).toBe(300);
  });

  it.each(["content", "spinner", "leaderboard"])("keeps %s untimed", (type) => {
    expect(effectiveSlideTimer(type, 10)).toBeNull();
    expect(effectiveSlideTimer(type, null)).toBeNull();
  });

  it("keeps quiz and other interactive timers unchanged", () => {
    for (const type of ["pickanswer", "truefalse", "shortanswer", "correctorder", "matchpairs", "poll", "wordcloud", "opentext"]) {
      expect(hasSlideTimer(type)).toBe(true);
    }
    for (const type of ["content", "spinner", "leaderboard"]) {
      expect(hasSlideTimer(type)).toBe(false);
    }
  });
});
