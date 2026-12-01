import { describe, expect, it } from "vitest";

import {
  WHEEL_PALETTE,
  WHEEL_POINTER_ANGLE_DEG,
  activeWheelParticipants,
  assignWheelColors,
  buildWheelSegments,
  colorForParticipant,
  computeSpinTarget,
  easeOutQuint,
  hashString,
  normalizeAngle,
  segmentCenterAngle,
  spinOffsetDeg,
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

  it("buildWheelSegments prefers the server-provided color map", () => {
    const segments = buildWheelSegments(
      [
        { id: "p1", displayName: "Alice" },
        { id: "p2", displayName: "Bob" },
      ],
      { p1: "#111111", p2: "#222222" },
    );
    expect(segments[0]?.color).toBe("#111111");
    expect(segments[1]?.color).toBe("#222222");
  });
});

describe("activeWheelParticipants", () => {
  it("removes excluded ids and keeps the join order of the rest", () => {
    const ps = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
    expect(activeWheelParticipants(ps, ["b", "d"]).map((p) => p.id)).toEqual(["a", "c"]);
    expect(activeWheelParticipants(ps, [])).toHaveLength(4);
    expect(activeWheelParticipants(ps, ["a", "b", "c", "d"])).toHaveLength(0);
  });
});

describe("assignWheelColors", () => {
  // deterministic LCG so the tests are stable
  const lcg = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };

  it("assigns one color per participant id", () => {
    const map = assignWheelColors(["a", "b", "c"], lcg(42));
    expect(Object.keys(map).sort()).toEqual(["a", "b", "c"]);
    for (const id of ["a", "b", "c"]) expect(typeof map[id]).toBe("string");
  });

  it("never gives the same color to adjacent segments (cyclic)", () => {
    for (const seed of [1, 7, 42, 1337, 90210]) {
      const ids = Array.from({ length: 8 }, (_, i) => "p" + i);
      const map = assignWheelColors(ids, lcg(seed));
      const colors = ids.map((id) => map[id]);
      for (let i = 0; i < colors.length; i++) {
        const next = colors[(i + 1) % colors.length];
        expect(colors[i]).not.toBe(next);
      }
    }
  });

  it("stays adjacency-safe beyond the 12 base colors (golden-angle extras)", () => {
    const ids = Array.from({ length: 30 }, (_, i) => "p" + i);
    const map = assignWheelColors(ids, lcg(5));
    const colors = ids.map((id) => map[id]);
    expect(new Set(colors).size).toBe(30);
    for (let i = 0; i < colors.length; i++) {
      expect(colors[i]).not.toBe(colors[(i + 1) % colors.length]);
    }
  });

  it("reshuffles on a new draw (different seeds can produce different assignments)", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const m1 = assignWheelColors(ids, lcg(1));
    const m2 = assignWheelColors(ids, lcg(2));
    const same = ids.every((id) => m1[id] === m2[id]);
    expect(same).toBe(false);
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
    expect(appearsAt).toBe(WHEEL_POINTER_ANGLE_DEG);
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
    expect(appearsAt).toBe(WHEEL_POINTER_ANGLE_DEG);
  });

  it("computeSpinTarget is a no-op with zero segments", () => {
    expect(computeSpinTarget(123, 0, 0)).toBe(123);
  });

  it("computeSpinTarget with an offset still lands inside the target segment", () => {
    const count = 6;
    const target = 4;
    const seg = 360 / count;
    for (const key of [111, 222, 333]) {
      const offset = spinOffsetDeg(key, count);
      expect(Math.abs(offset)).toBeLessThanOrEqual(seg * 0.3 + 1e-9);
      const to = computeSpinTarget(17, target, count, 5, offset);
      const appearsAt = normalizeAngle(segmentCenterAngle(target, count) + offset + to);
      const dist = Math.abs(normalizeAngle(appearsAt - WHEEL_POINTER_ANGLE_DEG));
      const d = Math.min(dist, 360 - dist);
      expect(d).toBeLessThanOrEqual(seg / 2);
    }
  });

  it("spinOffsetDeg is deterministic per spin key", () => {
    expect(spinOffsetDeg(999, 8)).toBe(spinOffsetDeg(999, 8));
    expect(spinOffsetDeg(999, 0)).toBe(0);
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
