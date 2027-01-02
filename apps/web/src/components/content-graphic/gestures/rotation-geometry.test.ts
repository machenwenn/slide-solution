import { describe, expect, it } from "vitest";
import { rotationHandleGeometry } from "./GraphicGestureOverlay";
import type { GesturePoint, GestureRect } from "./types";

function rotatePoint(point: GesturePoint, center: GesturePoint, angle: number): GesturePoint {
  const radians = angle * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const x = point.x - center.x;
  const y = point.y - center.y;
  return {
    x: center.x + x * cosine - y * sine,
    y: center.y + x * sine + y * cosine,
  };
}

describe("rotation handle geometry", () => {
  it.each([0, 45, 90, -30])("keeps the target and connector on the rotated north normal at %i degrees", (angle) => {
    const rect: GestureRect = { x: 100.25, y: 50.5, width: 401, height: 201 };
    const geometry = rotationHandleGeometry(rect, angle);
    const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const expectedNorth = rotatePoint({ x: center.x, y: rect.y }, center, angle);
    const normal = { x: expectedNorth.x - center.x, y: expectedNorth.y - center.y };
    const length = Math.hypot(normal.x, normal.y);
    const expectedHandle = {
      x: expectedNorth.x + normal.x / length * 32,
      y: expectedNorth.y + normal.y / length * 32,
    };
    expect(geometry.north.x).toBeCloseTo(expectedNorth.x, 10);
    expect(geometry.north.y).toBeCloseTo(expectedNorth.y, 10);
    expect(geometry.handle.x).toBeCloseTo(expectedHandle.x, 10);
    expect(geometry.handle.y).toBeCloseTo(expectedHandle.y, 10);
    expect(Math.hypot(
      geometry.handle.x - geometry.north.x,
      geometry.handle.y - geometry.north.y,
    )).toBeCloseTo(32, 10);
  });

  it.each([1, 1.25, 2])("preserves fractional CSS geometry at scale %s", (scale) => {
    const rect: GestureRect = { x: 20.5 * scale, y: 10.25 * scale, width: 333 * scale, height: 177 * scale };
    const geometry = rotationHandleGeometry(rect, 45);
    const axis = { x: geometry.handle.x - geometry.north.x, y: geometry.handle.y - geometry.north.y };
    const normal = { x: geometry.north.x - geometry.center.x, y: geometry.north.y - geometry.center.y };
    const cross = normal.x * axis.y - normal.y * axis.x;
    expect(Math.abs(cross) / Math.hypot(axis.x, axis.y)).toBeLessThanOrEqual(0.000001);
  });
});
