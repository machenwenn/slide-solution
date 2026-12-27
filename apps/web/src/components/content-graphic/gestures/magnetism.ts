import { contentGraphic } from "@slide-solution/shared";
import {
  moveGestureForSelection,
  moveItemIdsForSelection,
  moveItemsByLogicalDeltaForSelection,
} from "./transformations";
import type {
  GestureItem,
  GesturePoint,
  GestureRect,
  GestureRectangles,
  GestureViewport,
} from "./types";

export type GestureGuideAxis = "x" | "y";

export interface GestureGuide {
  readonly axis: GestureGuideAxis;
  readonly targetId: string;
  readonly movingId: string;
  readonly position: number;
  readonly distance: number;
}

export interface GestureMagnetismSample {
  readonly rectangles: GestureRectangles;
  readonly guides: readonly GestureGuide[];
}

interface Anchor {
  readonly id: string;
  readonly position: number;
  readonly priority: number;
  readonly order: number;
}

interface Candidate {
  readonly guide: GestureGuide;
  readonly correction: number;
  readonly target: Anchor;
  readonly moving: Anchor;
}

const ATTACH_DISTANCE = 5;
const RELEASE_DISTANCE = 8;
const EPSILON = 1e-7;

type AxisAnchors = Record<GestureGuideAxis, Anchor[]>;

function anchorsForRect(
  rect: GestureRect,
  rotation: number,
  prefix: string,
  priority: number,
): AxisAnchors {
  const bounds = contentGraphic.graphicRotatedBounds(rect, rotation);
  const anchors = (axis: GestureGuideAxis, start: number, extent: number): Anchor[] => [
    { id: `${prefix}:${axis}:start`, position: start, priority, order: 0 },
    { id: `${prefix}:${axis}:center`, position: start + extent / 2, priority, order: 1 },
    { id: `${prefix}:${axis}:end`, position: start + extent, priority, order: 2 },
  ];
  return {
    x: anchors("x", bounds.x, bounds.width),
    y: anchors("y", bounds.y, bounds.height),
  };
}

function planAnchors(viewport: GestureViewport): AxisAnchors {
  const { width, height } = viewport.logicalSize;
  return {
    x: [
      { id: "plan:x:center", position: width / 2, priority: 0, order: 0 },
      { id: "plan:x:start", position: 0, priority: 1, order: 0 },
      { id: "plan:x:end", position: width, priority: 1, order: 1 },
    ],
    y: [
      { id: "plan:y:center", position: height / 2, priority: 0, order: 0 },
      { id: "plan:y:start", position: 0, priority: 1, order: 0 },
      { id: "plan:y:end", position: height, priority: 1, order: 1 },
    ],
  };
}

function collectiveRect(
  items: readonly GestureItem[],
  movingIds: readonly string[],
  rectangles: GestureRectangles,
): GestureRect | null {
  const moving = items.filter((item) => movingIds.includes(item.id));
  if (moving.length === 0) return null;
  const bounds = moving.map((item) => contentGraphic.graphicRotatedBounds(
    rectangles[item.id] ?? item.rect,
    item.rotation ?? 0,
  ));
  const left = Math.min(...bounds.map((rect) => rect.x));
  const top = Math.min(...bounds.map((rect) => rect.y));
  const right = Math.max(...bounds.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...bounds.map((rect) => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function movingAnchors(
  items: readonly GestureItem[],
  movingIds: readonly string[],
  rectangles: GestureRectangles,
): AxisAnchors {
  if (movingIds.length > 1) {
    const rect = collectiveRect(items, movingIds, rectangles);
    return rect ? anchorsForRect(rect, 0, "collection", 0) : { x: [], y: [] };
  }
  const item = items.find((candidate) => candidate.id === movingIds[0]);
  if (!item) return { x: [], y: [] };
  return anchorsForRect(rectangles[item.id] ?? item.rect, item.rotation ?? 0, `moving:${item.id}`, 0);
}

function targetAnchors(
  items: readonly GestureItem[],
  movingIds: readonly string[],
  viewport: GestureViewport,
): AxisAnchors {
  const moving = new Set(movingIds);
  const result = planAnchors(viewport);
  const { width, height } = viewport.logicalSize;
  items.forEach((item, index) => {
    if (moving.has(item.id)) return;
    const bounds = contentGraphic.graphicRotatedBounds(item.rect, item.rotation ?? 0);
    const visible = bounds.x < width && bounds.x + bounds.width > 0 &&
      bounds.y < height && bounds.y + bounds.height > 0;
    if (!visible) return;
    const anchors = anchorsForRect(item.rect, item.rotation ?? 0, `object:${item.id}`, 10 + index);
    result.x.push(...anchors.x);
    result.y.push(...anchors.y);
  });
  return result;
}

function axisScale(viewport: GestureViewport, axis: GestureGuideAxis): number {
  return axis === "x"
    ? viewport.content.width / viewport.logicalSize.width
    : viewport.content.height / viewport.logicalSize.height;
}

function candidatesFor(
  axis: GestureGuideAxis,
  targets: readonly Anchor[],
  moving: readonly Anchor[],
  viewport: GestureViewport,
): Candidate[] {
  const scale = axisScale(viewport, axis);
  return targets.flatMap((target) => moving.map((anchor) => ({
    guide: {
      axis,
      targetId: target.id,
      movingId: anchor.id,
      position: target.position,
      distance: Math.abs(target.position - anchor.position) * scale,
    },
    correction: target.position - anchor.position,
    target,
    moving: anchor,
  })));
}

function compareCandidates(left: Candidate, right: Candidate): number {
  return left.guide.distance - right.guide.distance ||
    left.target.priority - right.target.priority ||
    left.target.order - right.target.order ||
    left.moving.priority - right.moving.priority ||
    left.moving.order - right.moving.order ||
    left.guide.targetId.localeCompare(right.guide.targetId) ||
    left.guide.movingId.localeCompare(right.guide.movingId);
}

function rankedCandidates(
  candidates: readonly Candidate[],
  previous: readonly GestureGuide[],
  axis: GestureGuideAxis,
): Candidate[] {
  const previousGuide = previous.find((guide) => guide.axis === axis);
  const held = previousGuide ? candidates.find((candidate) =>
    candidate.guide.targetId === previousGuide.targetId &&
    candidate.guide.movingId === previousGuide.movingId &&
    Math.abs(candidate.guide.position - previousGuide.position) <= EPSILON,
  ) : undefined;
  const attached = candidates.filter((candidate) =>
    candidate.guide.distance <= ATTACH_DISTANCE + EPSILON && candidate !== held,
  ).sort(compareCandidates);
  return held && held.guide.distance <= RELEASE_DISTANCE + EPSILON
    ? [held, ...attached]
    : attached;
}

export function sampleGestureMagnetism(
  items: readonly GestureItem[],
  targetIds: readonly string[],
  startClient: GesturePoint,
  currentClient: GesturePoint,
  viewport: GestureViewport,
  enabled: boolean,
  previous: readonly GestureGuide[] = [],
): GestureMagnetismSample {
  const freeRectangles = moveGestureForSelection(items, targetIds, startClient, currentClient, viewport);
  const movingIds = moveItemIdsForSelection(items, targetIds);
  const firstId = movingIds[0];
  const firstItem = items.find((item) => item.id === firstId);
  if (!enabled || !firstId || !firstItem) return { rectangles: freeRectangles, guides: [] };
  const freeFirst = freeRectangles[firstId] ?? firstItem.rect;
  const applied = {
    x: freeFirst.x - firstItem.rect.x,
    y: freeFirst.y - firstItem.rect.y,
  };
  const targets = targetAnchors(items, movingIds, viewport);
  const moving = movingAnchors(items, movingIds, freeRectangles);
  const choices = {
    x: rankedCandidates(candidatesFor("x", targets.x, moving.x, viewport), previous, "x"),
    y: rankedCandidates(candidatesFor("y", targets.y, moving.y, viewport), previous, "y"),
  };
  const evaluate = (x: Candidate | null, y: Candidate | null): GestureMagnetismSample | null => {
    const rectangles = moveItemsByLogicalDeltaForSelection(items, targetIds, {
      x: applied.x + (x?.correction ?? 0),
      y: applied.y + (y?.correction ?? 0),
    });
    const actual = movingAnchors(items, movingIds, rectangles);
    const selected = [x, y].filter((candidate): candidate is Candidate => candidate !== null);
    for (const candidate of selected) {
      const anchor = actual[candidate.guide.axis].find((entry) => entry.id === candidate.guide.movingId);
      if (!anchor || Math.abs(anchor.position - candidate.guide.position) * axisScale(viewport, candidate.guide.axis) > EPSILON) {
        return null;
      }
    }
    return { rectangles, guides: selected.map((candidate) => candidate.guide) };
  };
  for (const x of [...choices.x, null]) {
    for (const y of [...choices.y, null]) {
      if (!x && !y) return { rectangles: freeRectangles, guides: [] };
      const sample = evaluate(x, y);
      if (sample) return sample;
    }
  }
  return { rectangles: freeRectangles, guides: [] };
}
