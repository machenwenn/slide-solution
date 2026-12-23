import { describe, expect, it } from "vitest";

import {
  destinationPointToSource,
  normalizedRectToSource,
  placeImage,
  sourcePointToDestination,
  sourceRectToNormalized,
} from "./index";
import type {
  ImageFitMode,
  ImagePlacement,
  NormalizedRect,
  Point,
  Rect,
  Size,
} from "./types";

interface GeometryCase {
  readonly name: string;
  readonly source: Size;
  readonly frame: Rect;
}

interface PlacementCase extends GeometryCase {
  readonly mode: ImageFitMode;
  readonly focal: Point;
  readonly placement: ImagePlacement;
}

const geometryCases: readonly GeometryCase[] = [
  {
    name: "landscape in a square",
    source: { width: 1600, height: 900 },
    frame: { x: 0, y: 0, width: 400, height: 400 },
  },
  {
    name: "portrait in an offset frame",
    source: { width: 900, height: 1600 },
    frame: { x: 100, y: -50, width: 300, height: 500 },
  },
  {
    name: "square with equal ratios",
    source: { width: 800, height: 800 },
    frame: { x: -20, y: 30, width: 400, height: 400 },
  },
  {
    name: "landscape with equal ratios",
    source: { width: 1600, height: 900 },
    frame: { x: 10, y: 20, width: 400, height: 225 },
  },
  {
    name: "fractional offset geometry",
    source: { width: 1600.5, height: 900.25 },
    frame: { x: -10.25, y: 20.5, width: 333.3, height: 222.2 },
  },
  {
    name: "very small geometry",
    source: { width: 0.000001, height: 0.000002 },
    frame: { x: -0.000001, y: 0.000002, width: 0.000003, height: 0.000003 },
  },
  {
    name: "extreme landscape ratio",
    source: { width: 2000, height: 1 },
    frame: { x: 4, y: 8, width: 300, height: 120 },
  },
  {
    name: "extreme portrait ratio",
    source: { width: 1, height: 2000 },
    frame: { x: 4, y: 8, width: 300, height: 120 },
  },
];

const focalPoints: readonly Point[] = [
  { x: 0.5, y: 0.5 },
  { x: 0, y: 0 },
  { x: 1, y: 1 },
  { x: 0.25, y: 0.75 },
  { x: -0.5, y: 1.5 },
];

const modes: readonly ImageFitMode[] = ["contain", "cover"];

function forEachPlacement(callback: (placementCase: PlacementCase) => void): void {
  for (const geometry of geometryCases) {
    for (const mode of modes) {
      for (const focal of focalPoints) {
        callback({
          ...geometry,
          mode,
          focal,
          placement: placeImage(geometry.source, geometry.frame, mode, focal),
        });
      }
    }
  }
}

function magnitude(...values: number[]): number {
  return Math.max(Number.EPSILON, ...values.map((value) => Math.abs(value)));
}

function expectClose(actual: number, expected: number): void {
  expect(Math.abs(actual - expected) / magnitude(actual, expected)).toBeLessThanOrEqual(1e-9);
}

function expectRectClose(actual: Rect, expected: Rect): void {
  expectClose(actual.x, expected.x);
  expectClose(actual.y, expected.y);
  expectClose(actual.width, expected.width);
  expectClose(actual.height, expected.height);
}

function expectPointClose(actual: Point, expected: Point): void {
  expectClose(actual.x, expected.x);
  expectClose(actual.y, expected.y);
}

function expectInside(outer: Rect, inner: Rect): void {
  const tolerance =
    1e-9 *
    magnitude(
      outer.x,
      outer.y,
      outer.width,
      outer.height,
      inner.x,
      inner.y,
      inner.width,
      inner.height,
    );
  expect(inner.x).toBeGreaterThanOrEqual(outer.x - tolerance);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y - tolerance);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width + tolerance);
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height + tolerance);
}

function scaleSize(size: Size, factor: number): Size {
  return { width: size.width * factor, height: size.height * factor };
}

function scaleRect(rect: Rect, factor: number): Rect {
  return {
    x: rect.x * factor,
    y: rect.y * factor,
    width: rect.width * factor,
    height: rect.height * factor,
  };
}

function sourceBounds(source: Size): Rect {
  return { x: 0, y: 0, width: source.width, height: source.height };
}

describe("image geometry properties", () => {
  it("preserves uniform scale and finite positive geometry", () => {
    forEachPlacement(({ placement }) => {
      const { source, destination, scale } = placement;
      expectClose(destination.width / source.width, scale);
      expectClose(destination.height / source.height, scale);
      for (const value of [
        source.x,
        source.y,
        source.width,
        source.height,
        destination.x,
        destination.y,
        destination.width,
        destination.height,
        scale,
      ]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      expect(source.width).toBeGreaterThan(0);
      expect(source.height).toBeGreaterThan(0);
      expect(destination.width).toBeGreaterThan(0);
      expect(destination.height).toBeGreaterThan(0);
      expect(scale).toBeGreaterThan(0);
    });
  });

  it("keeps visible sources and contain destinations inside their bounds", () => {
    forEachPlacement(({ source, frame, mode, placement }) => {
      expectInside(sourceBounds(source), placement.source);
      if (mode === "contain") {
        expectInside(frame, placement.destination);
      } else {
        expectRectClose(placement.destination, frame);
      }
    });
  });

  it("covers the integral frame with the maximum scale in cover mode", () => {
    forEachPlacement(({ source, frame, mode, placement }) => {
      if (mode !== "cover") return;
      expectRectClose(placement.destination, frame);
      expectClose(
        placement.scale,
        Math.max(frame.width / source.width, frame.height / source.height),
      );
      expectInside(sourceBounds(source), placement.source);
    });
  });

  it("conserves the complete source with the minimum scale in contain mode", () => {
    forEachPlacement(({ source, frame, mode, placement }) => {
      if (mode !== "contain") return;
      expect(placement.source).toEqual(sourceBounds(source));
      expectClose(
        placement.scale,
        Math.min(frame.width / source.width, frame.height / source.height),
      );
      expectInside(frame, placement.destination);
    });
  });

  it("keeps normalized geometry stable when source resolution doubles", () => {
    forEachPlacement(({ source, frame, mode, focal, placement }) => {
      const doubledSource = scaleSize(source, 2);
      const doubled = placeImage(doubledSource, frame, mode, focal);
      expectRectClose(
        sourceRectToNormalized(placement.source, source),
        sourceRectToNormalized(doubled.source, doubledSource),
      );
      expectRectClose(doubled.destination, placement.destination);
      expectClose(doubled.scale, placement.scale / 2);
    });
  });

  it("scales rectangles uniformly while preserving the scale factor", () => {
    forEachPlacement(({ source, frame, mode, focal, placement }) => {
      for (const factor of [0.01, 100]) {
        const scaled = placeImage(
          scaleSize(source, factor),
          scaleRect(frame, factor),
          mode,
          focal,
        );
        expectRectClose(scaled.source, scaleRect(placement.source, factor));
        expectRectClose(scaled.destination, scaleRect(placement.destination, factor));
        expectClose(scaled.scale, placement.scale);
      }
    });
  });

  it("round-trips visible source and destination coordinates including edges", () => {
    forEachPlacement(({ placement }) => {
      const { source, destination } = placement;
      const sourcePoints = [
        { x: source.x, y: source.y },
        { x: source.x + source.width, y: source.y + source.height },
        { x: source.x + source.width / 2, y: source.y + source.height / 2 },
        { x: source.x + source.width * 0.2, y: source.y + source.height * 0.7 },
      ];
      for (const point of sourcePoints) {
        const mapped = sourcePointToDestination(point, placement);
        if (mapped === null) throw new Error("Expected a visible destination point");
        const roundTrip = destinationPointToSource(mapped, placement);
        if (roundTrip === null) throw new Error("Expected a visible source point");
        expectPointClose(roundTrip, point);
        const mappedAgain = sourcePointToDestination(roundTrip, placement);
        if (mappedAgain === null) throw new Error("Expected a repeated destination point");
        expectPointClose(mappedAgain, mapped);
      }

      const destinationPoints = [
        { x: destination.x, y: destination.y },
        { x: destination.x + destination.width, y: destination.y + destination.height },
        {
          x: destination.x + destination.width / 2,
          y: destination.y + destination.height / 2,
        },
        {
          x: destination.x + destination.width * 0.8,
          y: destination.y + destination.height * 0.3,
        },
      ];
      for (const point of destinationPoints) {
        const mapped = destinationPointToSource(point, placement);
        if (mapped === null) throw new Error("Expected a destination source point");
        const roundTrip = sourcePointToDestination(mapped, placement);
        if (roundTrip === null) throw new Error("Expected a repeated source point");
        expectPointClose(roundTrip, point);
      }
    });
  });

  it("returns null immediately outside either visible rectangle", () => {
    forEachPlacement(({ placement }) => {
      const sourceY = placement.source.y + placement.source.height / 2;
      const destinationY = placement.destination.y + placement.destination.height / 2;
      expect(
        sourcePointToDestination(
          { x: placement.source.x - placement.source.width, y: sourceY },
          placement,
        ),
      ).toBeNull();
      expect(
        destinationPointToSource(
          {
            x: placement.destination.x - placement.destination.width,
            y: destinationY,
          },
          placement,
        ),
      ).toBeNull();
    });
  });

  it("round-trips normalized crops at original and doubled resolutions", () => {
    const zones: readonly NormalizedRect[] = [
      { x: 0, y: 0, width: 1, height: 1 },
      { x: 0.1, y: 0.2, width: 0.5, height: 0.4 },
      { x: 0.333, y: 0.25, width: 0.333, height: 0.5 },
      { x: 0, y: 0, width: 0.000001, height: 1 },
    ];
    for (const { source } of geometryCases) {
      for (const size of [source, scaleSize(source, 2)]) {
        for (const zone of zones) {
          const pixels = normalizedRectToSource(zone, size);
          expectInside(sourceBounds(size), pixels);
          expectRectClose(sourceRectToNormalized(pixels, size), zone);
        }
      }
    }
  });

  it("does not mutate inputs or placements", () => {
    const source = Object.freeze({ width: 1600, height: 900 });
    const frame = Object.freeze({ x: 0, y: 0, width: 400, height: 400 });
    const focal = Object.freeze({ x: 0.5, y: 0.5 });
    const placement = placeImage(source, frame, "cover", focal);
    const placementSnapshot = {
      source: { ...placement.source },
      destination: { ...placement.destination },
      scale: placement.scale,
    };
    const pixelCrop = Object.freeze({ x: 350, y: 0, width: 900, height: 900 });
    const normalizedCrop = Object.freeze({ x: 0.1, y: 0.2, width: 0.5, height: 0.4 });
    const sourcePoint = Object.freeze({ x: 800, y: 450 });
    const destinationPoint = Object.freeze({ x: 200, y: 200 });
    const pixelCropSnapshot = { ...pixelCrop };
    const normalizedCropSnapshot = { ...normalizedCrop };
    Object.freeze(placement.source);
    Object.freeze(placement.destination);
    Object.freeze(placement);

    sourceRectToNormalized(pixelCrop, source);
    normalizedRectToSource(normalizedCrop, source);
    sourcePointToDestination(sourcePoint, placement);
    destinationPointToSource(destinationPoint, placement);

    expect(source).toEqual({ width: 1600, height: 900 });
    expect(frame).toEqual({ x: 0, y: 0, width: 400, height: 400 });
    expect(focal).toEqual({ x: 0.5, y: 0.5 });
    expect(placement).toEqual(placementSnapshot);
    expect(pixelCrop).toEqual(pixelCropSnapshot);
    expect(normalizedCrop).toEqual(normalizedCropSnapshot);
    expect(sourcePoint).toEqual({ x: 800, y: 450 });
    expect(destinationPoint).toEqual({ x: 200, y: 200 });
  });

  it("rejects invalid deterministic inputs in both modes", () => {
    const frame = { x: 0, y: 0, width: 400, height: 400 };
    for (const mode of modes) {
      for (const value of [
        0,
        -1,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ]) {
        expect(() =>
          placeImage({ width: value, height: 900 }, frame, mode),
        ).toThrow(RangeError);
        expect(() =>
          placeImage(
            { width: 1600, height: 900 },
            { ...frame, height: value },
            mode,
          ),
        ).toThrow(RangeError);
      }
      for (const focal of [
        { x: Number.NaN, y: 0.5 },
        { x: 0.5, y: Number.POSITIVE_INFINITY },
      ]) {
        expect(() =>
          placeImage({ width: 1600, height: 900 }, frame, mode, focal),
        ).toThrow(RangeError);
      }
    }
  });

  it("retains the documented numerical examples", () => {
    const source = { width: 1600, height: 900 };
    const frame = { x: 0, y: 0, width: 400, height: 400 };
    expect(placeImage(source, frame, "contain")).toEqual({
      source: { x: 0, y: 0, width: 1600, height: 900 },
      destination: { x: 0, y: 87.5, width: 400, height: 225 },
      scale: 0.25,
    });
    const centered = placeImage(source, frame, "cover");
    expect(centered.source).toEqual({ x: 350, y: 0, width: 900, height: 900 });
    expect(centered.destination).toEqual(frame);
    expectClose(centered.scale, 400 / 900);
    const right = placeImage(source, frame, "cover", { x: 1, y: 0.5 });
    expect(right.source).toEqual({ x: 700, y: 0, width: 900, height: 900 });
  });
});
