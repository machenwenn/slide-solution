import type { GestureItem, GesturePoint, GestureRect } from "./types";

const EPSILON = 1e-7;

export function normalizeSelectionRect(start: GesturePoint, end: GesturePoint): GestureRect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

export function rotateGesturePoint(point: GesturePoint, center: GesturePoint, rotation = 0): GesturePoint {
  const normalized = ((rotation % 360) + 360) % 360;
  if (normalized === 0) return { x: point.x, y: point.y };
  const radians = normalized * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const x = point.x - center.x;
  const y = point.y - center.y;
  return {
    x: center.x + x * cosine - y * sine,
    y: center.y + x * sine + y * cosine,
  };
}

export function rotatedRectPolygon(rect: GestureRect, rotation = 0): GesturePoint[] {
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  return [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ].map((point) => rotateGesturePoint(point, center, rotation));
}

export function rotatedRectBounds(rect: GestureRect, rotation = 0): GestureRect {
  const polygon = rotatedRectPolygon(rect, rotation);
  const xs = polygon.map((point) => point.x);
  const ys = polygon.map((point) => point.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return {
    x: left,
    y: top,
    width: Math.max(...xs) - left,
    height: Math.max(...ys) - top,
  };
}

export function pointInRotatedRect(point: GesturePoint, rect: GestureRect, rotation = 0): boolean {
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  const local = rotateGesturePoint(point, center, -rotation);
  return local.x >= rect.x - EPSILON && local.x <= rect.x + rect.width + EPSILON &&
    local.y >= rect.y - EPSILON && local.y <= rect.y + rect.height + EPSILON;
}

export function hitGestureItem(items: readonly GestureItem[], point: GesturePoint): GestureItem | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (!item || item.hitTest === false) continue;
    if (pointInRotatedRect(point, item.rect, item.rotation)) return item;
  }
  return null;
}

function clipPolygon(
  polygon: readonly GesturePoint[],
  axis: "x" | "y",
  boundary: number,
  keepGreater: boolean,
): GesturePoint[] {
  if (polygon.length === 0) return [];
  const inside = (point: GesturePoint) => keepGreater
    ? point[axis] >= boundary - EPSILON
    : point[axis] <= boundary + EPSILON;
  const result: GesturePoint[] = [];
  let previous = polygon[polygon.length - 1] as GesturePoint;
  let previousInside = inside(previous);
  for (const current of polygon) {
    const currentInside = inside(current);
    if (currentInside !== previousInside) {
      const denominator = current[axis] - previous[axis];
      const ratio = denominator === 0 ? 0 : (boundary - previous[axis]) / denominator;
      result.push({
        x: previous.x + (current.x - previous.x) * ratio,
        y: previous.y + (current.y - previous.y) * ratio,
      });
    }
    if (currentInside) result.push(current);
    previous = current;
    previousInside = currentInside;
  }
  return result;
}

function polygonArea(polygon: readonly GesturePoint[]): number {
  let area = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const current = polygon[index] as GesturePoint;
    const next = polygon[(index + 1) % polygon.length] as GesturePoint;
    area += current.x * next.y - next.x * current.y;
  }
  return Math.abs(area) / 2;
}

export function selectionIntersectionArea(selection: GestureRect, item: GestureItem): number {
  if (selection.width <= EPSILON || selection.height <= EPSILON) return 0;
  const polygon = rotatedRectPolygon(item.rect, item.rotation);
  const bounds = rotatedRectBounds(item.rect, item.rotation);
  if (
    bounds.x >= selection.x + selection.width - EPSILON ||
    bounds.x + bounds.width <= selection.x + EPSILON ||
    bounds.y >= selection.y + selection.height - EPSILON ||
    bounds.y + bounds.height <= selection.y + EPSILON
  ) return 0;
  const right = selection.x + selection.width;
  const bottom = selection.y + selection.height;
  const clipped = clipPolygon(
    clipPolygon(
      clipPolygon(
        clipPolygon(polygon, "x", selection.x, true),
        "x",
        right,
        false,
      ),
      "y",
      selection.y,
      true,
    ),
    "y",
    bottom,
    false,
  );
  const area = polygonArea(clipped);
  return area > EPSILON ? area : 0;
}

export function gestureItemsInSelection(items: readonly GestureItem[], selection: GestureRect): string[] {
  if (selection.width <= EPSILON || selection.height <= EPSILON) return [];
  return items.flatMap((item) => selectionIntersectionArea(selection, item) > 0 ? [item.id] : []);
}

export function mergeMarqueeSelection(
  startIds: readonly string[],
  startPrimaryId: string | null,
  memberIds: readonly string[],
  additive: boolean,
): { readonly ids: string[]; readonly primaryId: string | null } {
  const additions = memberIds.filter((id) => !startIds.includes(id));
  const ids = additive ? [...startIds, ...additions] : [...memberIds];
  const primaryId = additive
    ? additions[additions.length - 1] ?? startPrimaryId
    : memberIds[memberIds.length - 1] ?? null;
  return { ids, primaryId };
}
