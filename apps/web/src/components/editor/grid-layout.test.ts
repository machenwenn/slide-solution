import { describe, expect, it } from "vitest";
import { gridColumnCount, GRID_MAX_COLUMNS } from "./grid-layout";

describe("gridColumnCount", () => {
  it("matches the breakpoint table at every boundary", () => {
    expect(gridColumnCount(320)).toBe(1);
    expect(gridColumnCount(479)).toBe(1);
    expect(gridColumnCount(480)).toBe(2);
    expect(gridColumnCount(759)).toBe(2);
    expect(gridColumnCount(760)).toBe(3);
    expect(gridColumnCount(1039)).toBe(3);
    expect(gridColumnCount(1040)).toBe(4);
    expect(gridColumnCount(1359)).toBe(4);
    expect(gridColumnCount(1360)).toBe(5);
    expect(gridColumnCount(1920)).toBe(5);
    expect(gridColumnCount(3440)).toBe(GRID_MAX_COLUMNS);
  });

  it("never exceeds five columns and never goes below one", () => {
    for (const width of [0, -100, 1, 100000]) {
      const columns = gridColumnCount(width);
      expect(columns).toBeGreaterThanOrEqual(1);
      expect(columns).toBeLessThanOrEqual(GRID_MAX_COLUMNS);
    }
  });
});
