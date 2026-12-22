import { describe, expect, it } from "vitest";

import { countdownWakeDelays, estimateServerRemainingMs } from "./server-countdown";

describe("estimateServerRemainingMs", () => {
  it("uses the server timestamps and elapsed local time without rounding", () => {
    const timing = { phaseEndsAt: 30_000, serverNow: 10_000, localAtReceive: 1000 };
    expect(estimateServerRemainingMs(timing, 1000)).toBe(20_000);
    expect(estimateServerRemainingMs(timing, 3300)).toBe(17_700);
    expect(estimateServerRemainingMs(timing, 31_000)).toBe(-10_000);
  });

  it("returns null without a reliable server deadline", () => {
    expect(
      estimateServerRemainingMs({ phaseEndsAt: null, serverNow: 10_000, localAtReceive: 0 }, 0),
    ).toBeNull();
    expect(
      estimateServerRemainingMs({ phaseEndsAt: 10_000, serverNow: null, localAtReceive: 0 }, 0),
    ).toBeNull();
  });

  it("does not use negative elapsed time after a backwards clock adjustment", () => {
    const timing = { phaseEndsAt: 30_000, serverNow: 10_000, localAtReceive: 1000 };
    expect(estimateServerRemainingMs(timing, 500)).toBe(20_000);
  });
});

describe("countdownWakeDelays", () => {
  it("wakes at the countdown threshold and at expiry", () => {
    expect(countdownWakeDelays(30_000)).toEqual([25_000, 30_000]);
    expect(countdownWakeDelays(5001)).toEqual([1, 5001]);
  });

  it("only wakes at expiry inside the countdown window", () => {
    expect(countdownWakeDelays(5000)).toEqual([5000]);
    expect(countdownWakeDelays(2300)).toEqual([2300]);
    expect(countdownWakeDelays(1)).toEqual([1]);
  });

  it("does not schedule work after expiry or without a deadline", () => {
    expect(countdownWakeDelays(0)).toEqual([]);
    expect(countdownWakeDelays(-1)).toEqual([]);
    expect(countdownWakeDelays(null)).toEqual([]);
  });
});
