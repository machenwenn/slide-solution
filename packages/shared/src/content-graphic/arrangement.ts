import type { GraphicContentDocument } from "./document";
import {
  GRAPHIC_COORDINATE_LIMIT,
  GRAPHIC_DIMENSION_LIMIT,
  GRAPHIC_SURFACE_HEIGHT,
  GRAPHIC_SURFACE_WIDTH,
  type GraphicRect,
} from "./schema";
import { graphicRotatedBounds } from "./rotation";

export type GraphicAlignmentCommand = "left" | "center-x" | "right" | "top" | "center-y" | "bottom";
export type GraphicDistributionAxis = "x" | "y";
export type GraphicArrangementTarget = "slide" | "selection";
export type GraphicArrangementError =
  | "empty-selection"
  | "minimum-selection"
  | "nested-extremes"
  | "negative-space"
  | "technical-bounds";

export interface GraphicArrangementSuccess {
  readonly ok: true;
  readonly rectangles: Readonly<Record<string, GraphicRect>>;
}

export interface GraphicArrangementFailure {
  readonly ok: false;
  readonly error: GraphicArrangementError;
}

export type GraphicArrangementResult = GraphicArrangementSuccess | GraphicArrangementFailure;

export interface GraphicArrangementItem {
  readonly id: string;
  readonly rect: GraphicRect;
  readonly rotation?: number;
  readonly depth: number;
}

interface PositionedItem {
  readonly item: GraphicArrangementItem;
  readonly bounds: GraphicRect;
  readonly start: number;
  readonly end: number;
  readonly extent: number;
  readonly index: number;
}

const EPSILON = 1e-9;

function failure(error: GraphicArrangementError): GraphicArrangementFailure {
  return { ok: false, error };
}

function cleanCoordinate(value: number): number {
  return Math.abs(value) <= EPSILON ? 0 : value;
}

function selectedItems(
  items: readonly GraphicArrangementItem[],
  selectedIds: readonly string[],
): GraphicArrangementItem[] {
  const selected = new Set(selectedIds);
  return items.filter((item) => selected.has(item.id));
}

function collectiveBounds(items: readonly GraphicArrangementItem[]): GraphicRect | null {
  if (items.length === 0) return null;
  const bounds = items.map((item) => graphicRotatedBounds(item.rect, item.rotation ?? 0));
  const left = Math.min(...bounds.map((rect) => rect.x));
  const top = Math.min(...bounds.map((rect) => rect.y));
  const right = Math.max(...bounds.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...bounds.map((rect) => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function targetBounds(
  items: readonly GraphicArrangementItem[],
  target: GraphicArrangementTarget,
): GraphicRect | null {
  if (target === "slide") {
    return { x: 0, y: 0, width: GRAPHIC_SURFACE_WIDTH, height: GRAPHIC_SURFACE_HEIGHT };
  }
  return collectiveBounds(items);
}

function withinTechnicalBounds(rect: GraphicRect): boolean {
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  return Number.isFinite(rect.x) && Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) && Number.isFinite(rect.height) &&
    rect.width > 0 && rect.height > 0 &&
    rect.width <= GRAPHIC_DIMENSION_LIMIT && rect.height <= GRAPHIC_DIMENSION_LIMIT &&
    Math.abs(rect.x) <= GRAPHIC_COORDINATE_LIMIT &&
    Math.abs(rect.y) <= GRAPHIC_COORDINATE_LIMIT &&
    right <= GRAPHIC_COORDINATE_LIMIT + GRAPHIC_DIMENSION_LIMIT &&
    bottom <= GRAPHIC_COORDINATE_LIMIT + GRAPHIC_DIMENSION_LIMIT;
}

function arrangementResult(
  candidates: readonly { readonly item: GraphicArrangementItem; readonly rect: GraphicRect }[],
): GraphicArrangementResult {
  const rectangles: Record<string, GraphicRect> = {};
  for (const { item, rect } of candidates) {
    const candidate = {
      ...rect,
      x: cleanCoordinate(rect.x),
      y: cleanCoordinate(rect.y),
    };
    if (!withinTechnicalBounds(candidate)) return failure("technical-bounds");
    if (Math.abs(candidate.x - item.rect.x) > EPSILON || Math.abs(candidate.y - item.rect.y) > EPSILON) {
      rectangles[item.id] = candidate;
    }
  }
  return { ok: true, rectangles };
}

export function graphicArrangementItems(
  graphic: GraphicContentDocument,
  selectedIds: readonly string[],
): GraphicArrangementItem[] {
  const depth = new Map(graphic.elementOrder.map((id, index) => [id, index] as const));
  return selectedIds.flatMap((id) => {
    const element = graphic.elements[id];
    if (!element) return [];
    return [{
      id,
      rect: element.rect,
      rotation: "rotation" in element && typeof element.rotation === "number" ? element.rotation : 0,
      depth: depth.get(id) ?? Number.MAX_SAFE_INTEGER,
    }];
  });
}

export function alignGraphicItems(
  items: readonly GraphicArrangementItem[],
  selectedIds: readonly string[],
  command: GraphicAlignmentCommand,
  target: GraphicArrangementTarget,
): GraphicArrangementResult {
  const selected = selectedItems(items, selectedIds);
  const destination = targetBounds(selected, target);
  if (selected.length === 0 || !destination) return failure("empty-selection");
  const destinationCenterX = destination.x + destination.width / 2;
  const destinationCenterY = destination.y + destination.height / 2;
  return arrangementResult(selected.map((item) => {
    const bounds = graphicRotatedBounds(item.rect, item.rotation ?? 0);
    let x = item.rect.x;
    let y = item.rect.y;
    if (command === "left") x += destination.x - bounds.x;
    else if (command === "center-x") x += destinationCenterX - (bounds.x + bounds.width / 2);
    else if (command === "right") x += destination.x + destination.width - (bounds.x + bounds.width);
    else if (command === "top") y += destination.y - bounds.y;
    else if (command === "center-y") y += destinationCenterY - (bounds.y + bounds.height / 2);
    else y += destination.y + destination.height - (bounds.y + bounds.height);
    return { item, rect: { ...item.rect, x, y } };
  }));
}

export function alignGraphicElements(
  graphic: GraphicContentDocument,
  selectedIds: readonly string[],
  command: GraphicAlignmentCommand,
  target: GraphicArrangementTarget,
): GraphicArrangementResult {
  return alignGraphicItems(graphicArrangementItems(graphic, selectedIds), selectedIds, command, target);
}

function positionedItems(
  items: readonly GraphicArrangementItem[],
  axis: GraphicDistributionAxis,
): PositionedItem[] {
  return items.map((item, index) => {
    const bounds = graphicRotatedBounds(item.rect, item.rotation ?? 0);
    const start = axis === "x" ? bounds.x : bounds.y;
    const extent = axis === "x" ? bounds.width : bounds.height;
    return { item, bounds, start, end: start + extent, extent, index };
  }).sort((left, right) =>
    left.start - right.start || left.item.depth - right.item.depth || left.index - right.index,
  );
}

export function distributeGraphicItems(
  items: readonly GraphicArrangementItem[],
  selectedIds: readonly string[],
  axis: GraphicDistributionAxis,
  target: GraphicArrangementTarget,
): GraphicArrangementResult {
  const selected = selectedItems(items, selectedIds);
  if (selected.length < 3) return failure("minimum-selection");
  const sorted = positionedItems(selected, axis);
  const first = sorted[0] as PositionedItem;
  const last = sorted[sorted.length - 1] as PositionedItem;
  if (target === "selection" && (
    first.end > last.end + EPSILON ||
    (Math.abs(first.start - last.start) <= EPSILON && last.end > first.end + EPSILON)
  )) return failure("nested-extremes");
  const targetStart = target === "slide" ? 0 : first.start;
  const targetEnd = target === "slide"
    ? axis === "x" ? GRAPHIC_SURFACE_WIDTH : GRAPHIC_SURFACE_HEIGHT
    : last.end;
  const extentSum = sorted.reduce((sum, entry) => sum + entry.extent, 0);
  const rawGap = (targetEnd - targetStart - extentSum) / (sorted.length - 1);
  if (rawGap < -EPSILON) return failure("negative-space");
  const gap = Math.abs(rawGap) <= EPSILON ? 0 : rawGap;
  const candidates: { readonly item: GraphicArrangementItem; readonly rect: GraphicRect }[] = [];
  let nextStart = targetStart;
  for (let index = 0; index < sorted.length; index += 1) {
    const entry = sorted[index] as PositionedItem;
    const start = index === sorted.length - 1 ? targetEnd - entry.extent : nextStart;
    const delta = start - entry.start;
    candidates.push({
      item: entry.item,
      rect: {
        ...entry.item.rect,
        x: entry.item.rect.x + (axis === "x" ? delta : 0),
        y: entry.item.rect.y + (axis === "y" ? delta : 0),
      },
    });
    nextStart = start + entry.extent + gap;
  }
  return arrangementResult(candidates);
}

export function distributeGraphicElements(
  graphic: GraphicContentDocument,
  selectedIds: readonly string[],
  axis: GraphicDistributionAxis,
  target: GraphicArrangementTarget,
): GraphicArrangementResult {
  return distributeGraphicItems(graphicArrangementItems(graphic, selectedIds), selectedIds, axis, target);
}
