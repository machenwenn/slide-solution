import type { Point, Rect, Size } from "./types";

export function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} must be finite`);
  }
}

export function assertPositive(value: number, label: string): void {
  assertFinite(value, label);
  if (value <= 0) {
    throw new RangeError(`${label} must be strictly positive`);
  }
}

export function assertSize(size: Size): void {
  assertPositive(size.width, "width");
  assertPositive(size.height, "height");
}

export function assertRect(rect: Rect): void {
  assertFinite(rect.x, "rectangle x");
  assertFinite(rect.y, "rectangle y");
  assertPositive(rect.width, "rectangle width");
  assertPositive(rect.height, "rectangle height");
}

export function assertPoint(point: Point): void {
  assertFinite(point.x, "point x");
  assertFinite(point.y, "point y");
}
