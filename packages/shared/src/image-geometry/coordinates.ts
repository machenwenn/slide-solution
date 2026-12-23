import type { ImagePlacement, Point, Rect } from "./types";
import { assertFinite, assertPoint, assertPositive, assertRect } from "./validation";

function assertPlacement(placement: ImagePlacement): void {
  assertRect(placement.source);
  assertRect(placement.destination);
  assertPositive(placement.scale, "scale");
}

function includes(rect: Rect, point: Point): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function mapForward(
  value: number,
  sourceStart: number,
  sourceSize: number,
  destinationStart: number,
  destinationSize: number,
  scale: number,
): number {
  if (value === sourceStart) return destinationStart;
  if (value === sourceStart + sourceSize) return destinationStart + destinationSize;
  const mapped = destinationStart + (value - sourceStart) * scale;
  assertFinite(mapped, "mapped coordinate");
  return clamp(mapped, destinationStart, destinationStart + destinationSize);
}

function mapReverse(
  value: number,
  destinationStart: number,
  destinationSize: number,
  sourceStart: number,
  sourceSize: number,
  scale: number,
): number {
  if (value === destinationStart) return sourceStart;
  if (value === destinationStart + destinationSize) return sourceStart + sourceSize;
  const mapped = sourceStart + (value - destinationStart) / scale;
  assertFinite(mapped, "mapped coordinate");
  return clamp(mapped, sourceStart, sourceStart + sourceSize);
}

function makePoint(x: number, y: number): Point {
  const point = { x, y };
  assertPoint(point);
  return point;
}

export function sourcePointToDestination(
  point: Point,
  placement: ImagePlacement,
): Point | null {
  assertPoint(point);
  assertPlacement(placement);
  if (!includes(placement.source, point)) return null;
  return makePoint(
    mapForward(
      point.x,
      placement.source.x,
      placement.source.width,
      placement.destination.x,
      placement.destination.width,
      placement.scale,
    ),
    mapForward(
      point.y,
      placement.source.y,
      placement.source.height,
      placement.destination.y,
      placement.destination.height,
      placement.scale,
    ),
  );
}

export function destinationPointToSource(
  point: Point,
  placement: ImagePlacement,
): Point | null {
  assertPoint(point);
  assertPlacement(placement);
  if (!includes(placement.destination, point)) return null;
  return makePoint(
    mapReverse(
      point.x,
      placement.destination.x,
      placement.destination.width,
      placement.source.x,
      placement.source.width,
      placement.scale,
    ),
    mapReverse(
      point.y,
      placement.destination.y,
      placement.destination.height,
      placement.source.y,
      placement.source.height,
      placement.scale,
    ),
  );
}
