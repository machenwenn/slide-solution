import type { GraphicContentDocument } from "./document";
import type { GraphicRect } from "./schema";

export interface GraphicVector {
  readonly x: number;
  readonly y: number;
}

export interface GraphicRotationAxes {
  readonly u: GraphicVector;
  readonly v: GraphicVector;
}

export function normalizeGraphicRotation(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError("Rotation must be finite");
  const normalized = value % 360;
  const positive = normalized < 0 ? normalized + 360 : normalized;
  return positive === 0 ? 0 : positive;
}

export function graphicSignedAngleDelta(current: number, previous: number): number {
  return ((current - previous + 540) % 360) - 180;
}

export function graphicRectCenter(rect: GraphicRect): GraphicVector {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

export function graphicRotationAxes(rotation: number): GraphicRotationAxes {
  const radians = normalizeGraphicRotation(rotation) * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return {
    u: { x: cosine, y: sine },
    v: { x: -sine, y: cosine },
  };
}

export function rotateGraphicPoint(
  point: GraphicVector,
  center: GraphicVector,
  rotation = 0,
): GraphicVector {
  const normalized = normalizeGraphicRotation(rotation);
  if (normalized === 0) return { x: point.x, y: point.y };
  const { u, v } = graphicRotationAxes(normalized);
  const x = point.x - center.x;
  const y = point.y - center.y;
  return {
    x: center.x + x * u.x + y * v.x,
    y: center.y + x * u.y + y * v.y,
  };
}

export function graphicLocalCoordinates(
  point: GraphicVector,
  rect: GraphicRect,
  rotation = 0,
): GraphicVector {
  const center = graphicRectCenter(rect);
  const { u, v } = graphicRotationAxes(rotation);
  const x = point.x - center.x;
  const y = point.y - center.y;
  return {
    x: x * u.x + y * u.y,
    y: x * v.x + y * v.y,
  };
}

export function graphicPointFromLocalCoordinates(
  rect: GraphicRect,
  local: GraphicVector,
  rotation = 0,
): GraphicVector {
  const center = graphicRectCenter(rect);
  const { u, v } = graphicRotationAxes(rotation);
  return {
    x: center.x + local.x * u.x + local.y * v.x,
    y: center.y + local.x * u.y + local.y * v.y,
  };
}

export function graphicRectCorners(rect: GraphicRect, rotation = 0): GraphicVector[] {
  const halfWidth = rect.width / 2;
  const halfHeight = rect.height / 2;
  return [
    { x: -halfWidth, y: -halfHeight },
    { x: halfWidth, y: -halfHeight },
    { x: halfWidth, y: halfHeight },
    { x: -halfWidth, y: halfHeight },
  ].map((point) => graphicPointFromLocalCoordinates(rect, point, rotation));
}

export function graphicRotatedBounds(rect: GraphicRect, rotation = 0): GraphicRect {
  const normalized = normalizeGraphicRotation(rotation);
  if (normalized === 0) return { ...rect };
  const radians = normalized * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const width = Math.abs(rect.width * cosine) + Math.abs(rect.height * sine);
  const height = Math.abs(rect.width * sine) + Math.abs(rect.height * cosine);
  const center = graphicRectCenter(rect);
  return {
    x: center.x - width / 2,
    y: center.y - height / 2,
    width,
    height,
  };
}

export function graphicPointInRotatedRect(
  point: GraphicVector,
  rect: GraphicRect,
  rotation = 0,
  epsilon = 1e-7,
): boolean {
  const local = graphicLocalCoordinates(point, rect, rotation);
  return Math.abs(local.x) <= rect.width / 2 + epsilon &&
    Math.abs(local.y) <= rect.height / 2 + epsilon;
}

export function patchGraphicRotations<T extends GraphicContentDocument>(
  graphic: T,
  rotations: Readonly<Record<string, number>>,
): T {
  let changed = false;
  const elements = Object.fromEntries(
    Object.entries(graphic.elements).map(([id, element]) => {
      const rotation = rotations[id];
      if (rotation === undefined || !("rotation" in element)) return [id, element];
      const normalized = normalizeGraphicRotation(rotation);
      if (normalized === element.rotation) return [id, element];
      changed = true;
      return [id, { ...element, rotation: normalized }];
    }),
  );
  return changed ? { ...graphic, elements } : graphic;
}
