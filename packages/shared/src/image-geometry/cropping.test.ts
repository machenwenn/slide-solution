import { describe, expect, it } from "vitest";

import { normalizedRectToSource, sourceRectToNormalized } from "./index";
import type { NormalizedRect, Rect } from "./types";

function expectClose(actual: number, expected: number): void {
  const magnitude = Math.max(Math.abs(actual), Math.abs(expected), Number.EPSILON);
  expect(Math.abs(actual - expected) / magnitude).toBeLessThanOrEqual(1e-12);
}

function expectRectClose(actual: Rect, expected: Rect): void {
  expectClose(actual.x, expected.x);
  expectClose(actual.y, expected.y);
  expectClose(actual.width, expected.width);
  expectClose(actual.height, expected.height);
}

function expectNormalizedRectClose(actual: NormalizedRect, expected: NormalizedRect): void {
  expectClose(actual.x, expected.x);
  expectClose(actual.y, expected.y);
  expectClose(actual.width, expected.width);
  expectClose(actual.height, expected.height);
}

describe("source rectangle conversions", () => {
  it("converts a pixel crop to a normalized crop", () => {
    expect(
      sourceRectToNormalized(
        { x: 350, y: 0, width: 900, height: 900 },
        { width: 1600, height: 900 },
      ),
    ).toEqual({ x: 0.21875, y: 0, width: 0.5625, height: 1 });
  });

  it("converts a normalized crop to source pixels", () => {
    expect(
      normalizedRectToSource(
        { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
        { width: 1600, height: 900 },
      ),
    ).toEqual({ x: 400, y: 225, width: 800, height: 450 });
  });

  it("accepts the complete source and all of its edges", () => {
    const source = { width: 1600, height: 900 };
    const pixels = { x: 0, y: 0, width: 1600, height: 900 };
    const normalized = { x: 0, y: 0, width: 1, height: 1 };
    expect(sourceRectToNormalized(pixels, source)).toEqual(normalized);
    expect(normalizedRectToSource(normalized, source)).toEqual(pixels);
  });

  it("preserves fractional crops through round trips", () => {
    const source = { width: 1600.5, height: 900.25 };
    const pixels = { x: 100.25, y: 50.5, width: 1000.75, height: 500.25 };
    const normalized = sourceRectToNormalized(pixels, source);
    expectRectClose(normalizedRectToSource(normalized, source), pixels);
  });

  it("keeps the same normalized zone when source resolution doubles", () => {
    const normalized = { x: 0.1, y: 0.2, width: 0.5, height: 0.4 };
    const source = { width: 1600, height: 900 };
    const doubled = { width: 3200, height: 1800 };
    const pixels = normalizedRectToSource(normalized, source);
    const doubledPixels = normalizedRectToSource(normalized, doubled);
    expectRectClose(doubledPixels, {
      x: pixels.x * 2,
      y: pixels.y * 2,
      width: pixels.width * 2,
      height: pixels.height * 2,
    });
    expectNormalizedRectClose(sourceRectToNormalized(pixels, source), normalized);
    expectNormalizedRectClose(sourceRectToNormalized(doubledPixels, doubled), normalized);
  });

  it("tolerates only a few ulps of boundary drift", () => {
    const source = { width: 100, height: 100 };
    const roundoff = { x: 0, y: 0, width: 1 + Number.EPSILON, height: 1 };
    expect(() => normalizedRectToSource(roundoff, source)).not.toThrow();
    expect(() =>
      normalizedRectToSource({ x: 0, y: 0, width: 1.000001, height: 1 }, source),
    ).toThrow(RangeError);
  });

  it("rejects empty and overflowing pixel crops", () => {
    const source = { width: 100, height: 100 };
    const invalid: Rect[] = [
      { x: 0, y: 0, width: 0, height: 10 },
      { x: 0, y: 0, width: 10, height: 0 },
      { x: 0, y: 0, width: -1, height: 10 },
      { x: -1, y: 0, width: 10, height: 10 },
      { x: 0, y: -1, width: 10, height: 10 },
      { x: 95, y: 0, width: 10, height: 10 },
      { x: 0, y: 95, width: 10, height: 10 },
    ];
    for (const rect of invalid) {
      expect(() => sourceRectToNormalized(rect, source)).toThrow(RangeError);
    }
  });

  it("rejects empty and overflowing normalized crops", () => {
    const source = { width: 100, height: 100 };
    const invalid: NormalizedRect[] = [
      { x: 0, y: 0, width: 0, height: 0.5 },
      { x: 0, y: 0, width: 0.5, height: 0 },
      { x: -0.01, y: 0, width: 0.5, height: 0.5 },
      { x: 0, y: -0.01, width: 0.5, height: 0.5 },
      { x: 0.6, y: 0, width: 0.5, height: 0.5 },
      { x: 0, y: 0.6, width: 0.5, height: 0.5 },
    ];
    for (const rect of invalid) {
      expect(() => normalizedRectToSource(rect, source)).toThrow(RangeError);
    }
  });

  it("rejects non-finite inputs and unrepresentable results", () => {
    const source = { width: 100, height: 100 };
    expect(() =>
      sourceRectToNormalized({ x: Number.NaN, y: 0, width: 10, height: 10 }, source),
    ).toThrow(RangeError);
    expect(() =>
      normalizedRectToSource(
        { x: 0, y: 0, width: Number.POSITIVE_INFINITY, height: 1 },
        source,
      ),
    ).toThrow(RangeError);
    expect(() =>
      sourceRectToNormalized(
        { x: 0, y: 0, width: Number.MIN_VALUE, height: 1 },
        { width: Number.MAX_VALUE, height: 1 },
      ),
    ).toThrow(RangeError);
    expect(() =>
      normalizedRectToSource(
        { x: 1, y: 0, width: Number.MIN_VALUE, height: 1 },
        { width: Number.MAX_VALUE, height: 1 },
      ),
    ).toThrow(RangeError);
  });
});
