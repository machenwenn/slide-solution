import { describe, expect, it } from "vitest";

import { placeImage } from "./index";
import type { ImageFitMode, Rect } from "./types";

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

const squareFrame: Rect = { x: 0, y: 0, width: 400, height: 400 };
const landscape: Rect = { x: 0, y: 0, width: 1600, height: 900 };

describe("placeImage contain", () => {
  it("shows the entire landscape source centered in a square frame", () => {
    expect(placeImage({ width: 1600, height: 900 }, squareFrame, "contain")).toEqual({
      source: landscape,
      destination: { x: 0, y: 87.5, width: 400, height: 225 },
      scale: 0.25,
    });
  });

  it("shows the entire portrait source centered in a square frame", () => {
    expect(placeImage({ width: 900, height: 1600 }, squareFrame, "contain")).toEqual({
      source: { x: 0, y: 0, width: 900, height: 1600 },
      destination: { x: 87.5, y: 0, width: 225, height: 400 },
      scale: 0.25,
    });
  });

  it("handles square sources and equal aspect ratios without empty bands", () => {
    for (const source of [
      { width: 800, height: 800 },
      { width: 1600, height: 900 },
    ]) {
      const frame =
        source.width === source.height
          ? squareFrame
          : { x: 0, y: 0, width: 400, height: 225 };
      const placement = placeImage(source, frame, "contain");
      expect(placement.source).toEqual({ x: 0, y: 0, ...source });
      expect(placement.destination).toEqual(frame);
      expectClose(placement.scale, frame.width / source.width);
    }
  });

  it("preserves a negative, fractional frame offset", () => {
    const placement = placeImage(
      { width: 1600, height: 900 },
      { x: -10.25, y: 20.5, width: 400, height: 400 },
      "contain",
    );
    expect(placement.destination).toEqual({
      x: -10.25,
      y: 108,
      width: 400,
      height: 225,
    });
  });

  it("handles fractional source and frame dimensions", () => {
    const placement = placeImage(
      { width: 10.5, height: 5.25 },
      { x: 1.25, y: -2.5, width: 4, height: 4 },
      "contain",
    );
    expectRectClose(placement.destination, { x: 1.25, y: -1.5, width: 4, height: 2 });
    expectClose(placement.scale, 4 / 10.5);
  });

  it("handles very small representable formats", () => {
    const placement = placeImage(
      { width: 0.000001, height: 0.000002 },
      { x: 0, y: 0, width: 0.000003, height: 0.000003 },
      "contain",
    );
    expectRectClose(placement.destination, {
      x: 0.00000075,
      y: 0,
      width: 0.0000015,
      height: 0.000003,
    });
    expectClose(placement.scale, 1.5);
  });

  it("ignores every finite focal point", () => {
    const centered = placeImage({ width: 1600, height: 900 }, squareFrame, "contain");
    for (const focal of [
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 100, y: -50 },
    ]) {
      expect(placeImage({ width: 1600, height: 900 }, squareFrame, "contain", focal)).toEqual(
        centered,
      );
    }
  });
});

describe("placeImage cover", () => {
  it("centers the visible source window by default", () => {
    const placement = placeImage({ width: 1600, height: 900 }, squareFrame, "cover");
    expect(placement.source).toEqual({ x: 350, y: 0, width: 900, height: 900 });
    expect(placement.destination).toEqual(squareFrame);
    expectClose(placement.scale, 400 / 900);
  });

  it("bounds the visible source window at the right edge", () => {
    const placement = placeImage(
      { width: 1600, height: 900 },
      squareFrame,
      "cover",
      { x: 1, y: 0.5 },
    );
    expect(placement.source).toEqual({ x: 700, y: 0, width: 900, height: 900 });
  });

  it("clamps focal coordinates outside the normalized range", () => {
    const right = placeImage({ width: 1600, height: 900 }, squareFrame, "cover", {
      x: 50,
      y: 0.5,
    });
    const left = placeImage({ width: 1600, height: 900 }, squareFrame, "cover", {
      x: -50,
      y: 0.5,
    });
    expect(right.source.x).toBe(700);
    expect(left.source.x).toBe(0);
  });

  it("covers a square frame with a portrait source", () => {
    const placement = placeImage({ width: 900, height: 1600 }, squareFrame, "cover");
    expectRectClose(placement.source, { x: 0, y: 350, width: 900, height: 900 });
    expect(placement.destination).toEqual(squareFrame);
  });

  it("uses the complete source when aspect ratios are equal", () => {
    const frame = { x: 10, y: 20, width: 400, height: 225 };
    const placement = placeImage({ width: 1600, height: 900 }, frame, "cover", {
      x: 0.9,
      y: 0.1,
    });
    expect(placement.source).toEqual({ x: 0, y: 0, width: 1600, height: 900 });
    expect(placement.destination).toEqual(frame);
    expectClose(placement.scale, 0.25);
  });

  it("preserves frame offsets and fractional geometry", () => {
    const frame = { x: 1.25, y: -2.5, width: 4, height: 4 };
    const placement = placeImage({ width: 10.5, height: 5.25 }, frame, "cover");
    expectRectClose(placement.source, { x: 2.625, y: 0, width: 5.25, height: 5.25 });
    expect(placement.destination).toEqual(frame);
    expectClose(placement.scale, 4 / 5.25);
  });

  it("handles very small representable formats", () => {
    const placement = placeImage(
      { width: 0.000001, height: 0.000002 },
      { x: 0, y: 0, width: 0.000003, height: 0.000003 },
      "cover",
    );
    expectRectClose(placement.source, {
      x: 0,
      y: 0.0000005,
      width: 0.000001,
      height: 0.000001,
    });
    expectClose(placement.scale, 3);
  });
});

describe("placeImage validation", () => {
  it("rejects non-finite and non-positive source dimensions", () => {
    for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() =>
        placeImage({ width: value, height: 100 }, squareFrame, "contain"),
      ).toThrow(RangeError);
      expect(() =>
        placeImage({ width: 100, height: value }, squareFrame, "cover"),
      ).toThrow(RangeError);
    }
  });

  it("rejects invalid frame dimensions and non-finite frame positions", () => {
    for (const value of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        placeImage(
          { width: 100, height: 100 },
          { x: 0, y: 0, width: value, height: 100 },
          "contain",
        ),
      ).toThrow(RangeError);
    }
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() =>
        placeImage(
          { width: 100, height: 100 },
          { x: value, y: 0, width: 100, height: 100 },
          "cover",
        ),
      ).toThrow(RangeError);
    }
  });

  it("rejects non-finite focal coordinates in both modes", () => {
    for (const mode of ["contain", "cover"] as const) {
      for (const focal of [
        { x: Number.NaN, y: 0.5 },
        { x: 0.5, y: Number.POSITIVE_INFINITY },
      ]) {
        expect(() =>
          placeImage({ width: 100, height: 100 }, squareFrame, mode, focal),
        ).toThrow(RangeError);
      }
    }
  });

  it("rejects results that overflow or underflow", () => {
    expect(() =>
      placeImage(
        { width: Number.MIN_VALUE, height: Number.MIN_VALUE },
        { x: 0, y: 0, width: Number.MAX_VALUE, height: Number.MAX_VALUE },
        "cover",
      ),
    ).toThrow(RangeError);
    expect(() =>
      placeImage(
        { width: Number.MAX_VALUE, height: Number.MAX_VALUE },
        { x: 0, y: 0, width: Number.MIN_VALUE, height: Number.MIN_VALUE },
        "contain",
      ),
    ).toThrow(RangeError);
  });

  it("rejects an unsupported runtime mode", () => {
    expect(() =>
      placeImage({ width: 100, height: 100 }, squareFrame, "fill" as ImageFitMode),
    ).toThrow(RangeError);
  });
});
