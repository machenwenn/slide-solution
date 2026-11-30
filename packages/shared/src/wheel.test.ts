import { describe, expect, it } from "vitest";

import {
  WHEEL_PALETTE,
  buildWheelSegments,
  colorForParticipant,
  computeSpinTarget,
  easeOutQuint,
  hashString,
  normalizeAngle,
  segmentCenterAngle,
} from "./wheel";

describe("wheel segments", () => {
  it("assigns a deterministic palette color per participant id", () => {
    const a1 = colorForParticipant("alice-id");
    const a2 = colorForParticipant("alice-id");
    const b = colorForParticipant("bob-id");
    expect(a1).toBe(a2);
    expect(WHEEL_PALETTE).toContain(a1);
    expect(WHEEL_PALETTE).toContain(b);
  });

  it("hashString is stable and differs across ids", () => {
    expect(hashString("x")).toBe(hashString("x"));
    expect(hashString("alice")).not.toBe(hashString("bob"));
  });

  it("buildWheelSegments keeps order, labels and one color per participant", () => {
    const segments = buildWheelSegments([
      { id: "p1", displayName: "Alice" },
      { id: "p2", displayName: "Bob" },
    ]);
    expect(segments).toEqual([
      { id: "p1", label: "Alice", color: colorForParticipant("p1") },
      { id: "p2", label: "Bob", color: colorForParticipant("p2") },
    ]);
  });
});

describe("wheel geometry", () => {
  it("normalizeAngle maps to [0, 360)", () => {
    expect(normalizeAngle(0)).toBe(0);
    expect(normalizeAngle(360)).toBe(0);
    expect(normalizeAngle(-90)).toBe(270);
    expect(normalizeAngle(725)).toBe(5);
  });

  it("segmentCenterAngle centers segment 0 of 4 at 45deg", () => {
    expect(segmentCenterAngle(0, 4)).toBe(45);
    expect(segmentCenterAngle(3, 4)).toBe(315);
    expect(segmentCenterAngle(0, 0)).toBe(0);
  });

  it("computeSpinTarget lands the target segment center under the top pointer", () => {
    const count = 4;
    const target = 2;
    const from = 0;
    const to = computeSpinTarget(from, target, count, 5);
    // after rotating the wheel by `to`, the segment center appears at:
    const appearsAt = normalizeAngle(segmentCenterAngle(target, count) + to);
    expect(appearsAt).toBe(0);
    // always spins forward by at least fullTurns turns
    expect(to - from).toBeGreaterThanOrEqual(5 * 360);
    expect(to - from).toBeLessThan(6 * 360 + 360);
  });

  it("computeSpinTarget keeps momentum across consecutive spins", () => {
    const count = 6;
    const first = computeSpinTarget(0, 1, count, 5);
    const second = computeSpinTarget(first, 3, count, 5);
    expect(second).toBeGreaterThan(first);
    const appearsAt = normalizeAngle(segmentCenterAngle(3, count) + second);
    expect(appearsAt).toBe(0);
  });

  it("computeSpinTarget is a no-op with zero segments", () => {
    expect(computeSpinTarget(123, 0, 0)).toBe(123);
  });
});

describe("easeOutQuint", () => {
  it("is monotonic from 0 to 1 and eases out (fast start)", () => {
    expect(easeOutQuint(0)).toBe(0);
    expect(easeOutQuint(1)).toBe(1);
    expect(easeOutQuint(0.5)).toBeGreaterThan(0.5);
    expect(easeOutQuint(0.2)).toBeLessThanOrEqual(1);
    expect(easeOutQuint(-1)).toBe(0);
    expect(easeOutQuint(2)).toBe(1);
  });
});
