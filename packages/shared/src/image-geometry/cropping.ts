import type { NormalizedRect, Rect, Size } from "./types";
import { assertRect, assertSize } from "./validation";

const ROUNDING_TOLERANCE = 32 * Number.EPSILON;

function tolerance(...values: number[]): number {
  return ROUNDING_TOLERANCE * Math.max(1, ...values.map((value) => Math.abs(value)));
}

function assertSourceCrop(rect: Rect, source: Size): void {
  const horizontalTolerance = tolerance(rect.x, rect.width, source.width);
  const verticalTolerance = tolerance(rect.y, rect.height, source.height);
  if (
    rect.x < -horizontalTolerance ||
    rect.y < -verticalTolerance ||
    rect.x + rect.width > source.width + horizontalTolerance ||
    rect.y + rect.height > source.height + verticalTolerance
  ) {
    throw new RangeError("crop must remain inside the source");
  }
}

function assertNormalizedCrop(rect: NormalizedRect): void {
  const horizontalTolerance = tolerance(rect.x, rect.width, 1);
  const verticalTolerance = tolerance(rect.y, rect.height, 1);
  if (
    rect.x < -horizontalTolerance ||
    rect.y < -verticalTolerance ||
    rect.x + rect.width > 1 + horizontalTolerance ||
    rect.y + rect.height > 1 + verticalTolerance
  ) {
    throw new RangeError("normalized crop must remain inside the unit square");
  }
}

export function sourceRectToNormalized(rect: Rect, source: Size): NormalizedRect {
  assertSize(source);
  assertRect(rect);
  assertSourceCrop(rect, source);
  const normalized = {
    x: rect.x / source.width,
    y: rect.y / source.height,
    width: rect.width / source.width,
    height: rect.height / source.height,
  };
  assertRect(normalized);
  return normalized;
}

export function normalizedRectToSource(rect: NormalizedRect, source: Size): Rect {
  assertSize(source);
  assertRect(rect);
  assertNormalizedCrop(rect);
  const pixels = {
    x: rect.x * source.width,
    y: rect.y * source.height,
    width: rect.width * source.width,
    height: rect.height * source.height,
  };
  assertRect(pixels);
  assertSourceCrop(pixels, source);
  return pixels;
}
