import { describe, expect, it } from "vitest";

import {
  destinationPointToSource,
  placeImage,
  sourcePointToDestination,
} from "./index";
import type { Point } from "./types";

function expectClose(actual: number, expected: number): void {
  const magnitude = Math.max(Math.abs(actual), Math.abs(expected), Number.EPSILON);
  expect(Math.abs(actual - expected) / magnitude).toBeLessThanOrEqual(1e-12);
}

function expectPointClose(actual: Point, expected: Point): void {
  expectClose(actual.x, expected.x);
  expectClose(actual.y, expected.y);
}

describe("sourcePointToDestination", () => {
  it("maps interior points and includes every source edge", () => {
    const placement = placeImage(
      { width: 1600, height: 900 },
      { x: 0, y: 0, width: 400, height: 400 },
      "contain",
    );
    expect(sourcePointToDestination({ x: 800, y: 450 }, placement)).toEqual({ x: 200, y: 200 });
    expect(sourcePointToDestination({ x: 0, y: 0 }, placement)).toEqual({ x: 0, y: 87.5 });
    expect(sourcePointToDestination({ x: 1600, y: 0 }, placement)).toEqual({ x: 400, y: 87.5 });
    expect(sourcePointToDestination({ x: 0, y: 900 }, placement)).toEqual({ x: 0, y: 312.5 });
    expect(sourcePointToDestination({ x: 1600, y: 900 }, placement)).toEqual({
      x: 400,
      y: 312.5,
    });
  });

  it("returns null outside the visible cover window", () => {
    const placement = placeImage(
      { width: 1600, height: 900 },
      { x: 0, y: 0, width: 400, height: 400 },
      "cover",
    );
    for (const point of [
      { x: 349.999, y: 450 },
      { x: 1250.001, y: 450 },
      { x: 800, y: -0.001 },
      { x: 800, y: 900.001 },
    ]) {
      expect(sourcePointToDestination(point, placement)).toBeNull();
    }
  });

  it("maps cover edges exactly", () => {
    const placement = placeImage(
      { width: 1600, height: 900 },
      { x: 10, y: 20, width: 400, height: 400 },
      "cover",
    );
    expect(sourcePointToDestination({ x: 350, y: 0 }, placement)).toEqual({ x: 10, y: 20 });
    expect(sourcePointToDestination({ x: 1250, y: 900 }, placement)).toEqual({ x: 410, y: 420 });
  });
});

describe("destinationPointToSource", () => {
  it("maps destination points back to the source including edges", () => {
    const placement = placeImage(
      { width: 1600, height: 900 },
      { x: 0, y: 0, width: 400, height: 400 },
      "contain",
    );
    expect(destinationPointToSource({ x: 200, y: 200 }, placement)).toEqual({ x: 800, y: 450 });
    expect(destinationPointToSource({ x: 0, y: 87.5 }, placement)).toEqual({ x: 0, y: 0 });
    expect(destinationPointToSource({ x: 400, y: 312.5 }, placement)).toEqual({
      x: 1600,
      y: 900,
    });
  });

  it("returns null in contain bands and outside the destination", () => {
    const placement = placeImage(
      { width: 1600, height: 900 },
      { x: 0, y: 0, width: 400, height: 400 },
      "contain",
    );
    for (const point of [
      { x: 200, y: 0 },
      { x: 200, y: 87.499 },
      { x: 200, y: 312.501 },
      { x: 200, y: 400 },
      { x: -0.001, y: 200 },
      { x: 400.001, y: 200 },
    ]) {
      expect(destinationPointToSource(point, placement)).toBeNull();
    }
    expect(destinationPointToSource({ x: 200, y: 87.5 }, placement)).toEqual({ x: 800, y: 0 });
    expect(destinationPointToSource({ x: 200, y: 312.5 }, placement)).toEqual({
      x: 800,
      y: 900,
    });
  });

  it("returns null outside a cover frame", () => {
    const placement = placeImage(
      { width: 1600, height: 900 },
      { x: 10, y: 20, width: 400, height: 400 },
      "cover",
    );
    for (const point of [
      { x: 9.999, y: 100 },
      { x: 410.001, y: 100 },
      { x: 100, y: 19.999 },
      { x: 100, y: 420.001 },
    ]) {
      expect(destinationPointToSource(point, placement)).toBeNull();
    }
  });

  it("round-trips fractional interior points and edges in both modes", () => {
    for (const mode of ["contain", "cover"] as const) {
      const placement = placeImage(
        { width: 1600.5, height: 900.25 },
        { x: -10.25, y: 20.5, width: 333.3, height: 222.2 },
        mode,
        { x: 0.63, y: 0.37 },
      );
      const points = [
        { x: placement.source.x, y: placement.source.y },
        {
          x: placement.source.x + placement.source.width,
          y: placement.source.y + placement.source.height,
        },
        {
          x: placement.source.x + placement.source.width * 0.37,
          y: placement.source.y + placement.source.height * 0.61,
        },
      ];
      for (const point of points) {
        const destination = sourcePointToDestination(point, placement);
        if (destination === null) throw new Error("Expected a destination point");
        const source = destinationPointToSource(destination, placement);
        if (source === null) throw new Error("Expected a source point");
        expectPointClose(source, point);
      }
    }
  });
});

describe("point conversion validation", () => {
  it("rejects non-finite points and invalid placements", () => {
    const placement = placeImage(
      { width: 1600, height: 900 },
      { x: 0, y: 0, width: 400, height: 400 },
      "cover",
    );
    expect(() => sourcePointToDestination({ x: Number.NaN, y: 0 }, placement)).toThrow(
      RangeError,
    );
    expect(() =>
      destinationPointToSource({ x: 0, y: Number.POSITIVE_INFINITY }, placement),
    ).toThrow(RangeError);
    expect(() =>
      sourcePointToDestination({ x: 0, y: 0 }, { ...placement, scale: 0 }),
    ).toThrow(RangeError);
    expect(() =>
      sourcePointToDestination({ x: 0, y: 0 }, {
        ...placement,
        source: { x: Number.MAX_VALUE, y: 0, width: Number.MIN_VALUE, height: 1 },
      }),
    ).toThrow(RangeError);
  });
});
