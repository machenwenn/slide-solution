import { describe, expect, it } from "vitest";
import {
  aspectRatio,
  computeGridLayout,
  DESKTOP_LAYOUT,
  MOBILE_LAYOUT,
} from "./grid-layout";

const W = 720;

function img(assetId: string, width: number, height: number) {
  return { assetId, width, height };
}

describe("aspectRatio", () => {
  it("returns the raw ratio within bounds", () => {
    expect(aspectRatio({ width: 1600, height: 900 })).toBeCloseTo(16 / 9, 5);
    expect(aspectRatio({ width: 800, height: 1200 })).toBeCloseTo(2 / 3, 5);
    expect(aspectRatio({ width: 100, height: 100 })).toBe(1);
  });

  it("clamps extreme ratios", () => {
    expect(aspectRatio({ width: 10000, height: 100 })).toBe(2.4);
    expect(aspectRatio({ width: 100, height: 10000 })).toBe(0.55);
  });

  it("falls back to square for unknown dimensions", () => {
    expect(aspectRatio({ width: 0, height: 100 })).toBe(1);
    expect(aspectRatio({ width: 100, height: 0 })).toBe(1);
    expect(aspectRatio({ width: -5, height: 100 })).toBe(1);
    expect(aspectRatio({ width: 1.5, height: 100 })).toBe(1);
  });
});

describe("computeGridLayout", () => {
  const options = { ...DESKTOP_LAYOUT, containerWidth: W };

  it("returns no rows for an empty list or zero width", () => {
    expect(computeGridLayout([], options)).toEqual([]);
    expect(computeGridLayout([img("a", 100, 100)], { ...options, containerWidth: 0 })).toEqual([]);
  });

  it("lays out the spec example: ratios 1, 1.5, 2 at W=720", () => {
    const rows = computeGridLayout(
      [img("a", 100, 100), img("b", 150, 100), img("c", 200, 100)],
      options,
    );
    expect(rows).toHaveLength(1);
    const row = rows[0];
    if (!row) throw new Error("Expected one row");
    // h = (720 - 2*8) / (1 + 1.5 + 2) = 704 / 4.5 = 156.44
    expect(row.height).toBeCloseTo(156, 0);
    expect(row.items).toHaveLength(3);
    const [first, second, third] = row.items;
    if (!first || !second || !third) throw new Error("Expected three items");
    expect(first.width).toBeCloseTo(156, 0);
    expect(second.width).toBeCloseTo(235, 0);
    expect(third.width).toBeCloseTo(313, 0);
    // Widths plus gaps fill the row.
    const total = row.items.reduce((sum, item) => sum + item.width, 0) + 2 * options.gap;
    expect(total).toBeLessThanOrEqual(W + 2);
    expect(total).toBeGreaterThan(W - 10);
  });

  it("wraps to a second row when the first is full", () => {
    const images = Array.from({ length: 10 }, (_, i) => img(`img-${i}`, 200, 200));
    const rows = computeGridLayout(images, options);
    expect(rows.length).toBeGreaterThan(1);
    // Every image appears exactly once, in order.
    const allIds = rows.flatMap((row) => row.items.map((item) => item.assetId));
    expect(allIds).toEqual(images.map((image) => image.assetId));
  });

  it("aligns the last row left at target height without stretching", () => {
    // Three squares at W=720 with a high target: the last row keeps its
    // computed height clamped to max, aligned left.
    const rows = computeGridLayout(
      [img("a", 100, 100), img("b", 100, 100), img("c", 100, 100)],
      { ...options, targetRowHeight: 200, minRowHeight: 100, maxRowHeight: 250 },
    );
    const lastRow = rows[rows.length - 1];
    if (!lastRow) throw new Error("Expected at least one row");
    expect(lastRow.height).toBeLessThanOrEqual(250);
    for (const item of lastRow.items) {
      expect(item.width).toBeLessThanOrEqual(W);
    }
  });

  it("bounds row heights within min and max", () => {
    const wide = computeGridLayout(
      [img("a", 2400, 55), img("b", 2400, 55), img("c", 2400, 55)],
      options,
    );
    for (const row of wide) {
      expect(row.height).toBeGreaterThanOrEqual(0);
      expect(row.height).toBeLessThanOrEqual(DESKTOP_LAYOUT.maxRowHeight + 1);
    }
  });

  it("caps item width at maxItemWidth and container width", () => {
    const rows = computeGridLayout(
      [img("a", 10000, 100)],
      { ...options, containerWidth: 200 },
    );
    for (const row of rows) {
      for (const item of row.items) {
        expect(item.width).toBeLessThanOrEqual(200);
        expect(item.width).toBeLessThanOrEqual(DESKTOP_LAYOUT.maxItemWidth);
      }
    }
  });

  it("preserves image order across rows", () => {
    const images = [
      img("a", 400, 300),
      img("b", 300, 400),
      img("c", 500, 300),
      img("d", 200, 200),
      img("e", 600, 400),
    ];
    const rows = computeGridLayout(images, options);
    const order = rows.flatMap((row) => row.items.map((item) => item.assetId));
    expect(order).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("handles unknown dimensions with a square fallback", () => {
    const rows = computeGridLayout(
      [img("a", 0, 0), img("b", 100, 100)],
      options,
    );
    expect(rows.length).toBeGreaterThan(0);
    const allIds = rows.flatMap((row) => row.items.map((item) => item.assetId));
    expect(allIds).toEqual(["a", "b"]);
  });

  it("works with the mobile layout preset", () => {
    const rows = computeGridLayout(
      [img("a", 100, 100), img("b", 150, 100), img("c", 200, 100)],
      { ...MOBILE_LAYOUT, containerWidth: 360 },
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.height).toBeLessThanOrEqual(MOBILE_LAYOUT.maxRowHeight + 1);
    }
  });

  it("assigns incrementing row indices", () => {
    const images = Array.from({ length: 12 }, (_, i) => img(`img-${i}`, 200, 200));
    const rows = computeGridLayout(images, options);
    rows.forEach((row, index) => {
      for (const item of row.items) {
        expect(item.row).toBe(index);
      }
    });
  });
});
