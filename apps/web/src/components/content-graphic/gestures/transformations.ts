import { contentGraphic } from "@slide-solution/shared";
import type { CSSProperties } from "react";
import type {
  GestureHandle,
  GestureItem,
  GesturePoint,
  GestureRect,
  GestureRectangles,
  GestureRotations,
  GestureViewport,
} from "./types";

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${label} must be finite`);
}

function assertPositive(value: number, label: string): void {
  assertFinite(value, label);
  if (value <= 0) throw new RangeError(`${label} must be positive`);
}

function assertRect(rect: GestureRect, label: string): void {
  assertFinite(rect.x, `${label} x`);
  assertFinite(rect.y, `${label} y`);
  assertPositive(rect.width, `${label} width`);
  assertPositive(rect.height, `${label} height`);
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function copyRect(rect: GestureRect): GestureRect {
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

export function rectanglesFromItems(items: readonly GestureItem[]): GestureRectangles {
  return Object.fromEntries(items.map((item) => [item.id, copyRect(item.rect)]));
}

export function rotationsFromItems(items: readonly GestureItem[]): GestureRotations {
  return Object.fromEntries(items.map((item) => [
    item.id,
    contentGraphic.normalizeGraphicRotation(item.rotation ?? 0),
  ]));
}

export function rotationsEqual(a: GestureRotations, b: GestureRotations): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => a[key] === b[key]);
}

export function rectanglesEqual(a: GestureRectangles, b: GestureRectangles): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => {
    const left = a[key];
    const right = b[key];
    return (
      left !== undefined &&
      right !== undefined &&
      left.x === right.x &&
      left.y === right.y &&
      left.width === right.width &&
      left.height === right.height
    );
  });
}

function viewportScale(viewport: GestureViewport): GesturePoint {
  const { logicalSize, content } = viewport;
  assertPositive(logicalSize.width, "Logical width");
  assertPositive(logicalSize.height, "Logical height");
  assertRect(content, "Displayed content");
  return {
    x: content.width / logicalSize.width,
    y: content.height / logicalSize.height,
  };
}

export function clientToLogicalPoint(viewport: GestureViewport, point: GesturePoint): GesturePoint {
  const scale = viewportScale(viewport);
  assertFinite(point.x, "Client x");
  assertFinite(point.y, "Client y");
  return {
    x: (point.x - viewport.content.x) / scale.x,
    y: (point.y - viewport.content.y) / scale.y,
  };
}

export function logicalPointToClient(viewport: GestureViewport, point: GesturePoint): GesturePoint {
  const scale = viewportScale(viewport);
  assertFinite(point.x, "Logical x");
  assertFinite(point.y, "Logical y");
  return {
    x: viewport.content.x + point.x * scale.x,
    y: viewport.content.y + point.y * scale.y,
  };
}

export function logicalRectToClient(viewport: GestureViewport, rect: GestureRect): GestureRect {
  assertRect(rect, "Logical rectangle");
  const scale = viewportScale(viewport);
  const origin = logicalPointToClient(viewport, rect);
  return {
    x: origin.x,
    y: origin.y,
    width: rect.width * scale.x,
    height: rect.height * scale.y,
  };
}

export function clientDeltaToLogical(viewport: GestureViewport, delta: GesturePoint): GesturePoint {
  const origin = clientToLogicalPoint(viewport, { x: 0, y: 0 });
  const point = clientToLogicalPoint(viewport, delta);
  return { x: point.x - origin.x, y: point.y - origin.y };
}

function movedItemIds(items: readonly GestureItem[], targetId: string): string[] {
  const target = items.find((item) => item.id === targetId);
  if (!target) throw new RangeError(`Unknown gesture item: ${targetId}`);
  if (!target.operations.move) return [];
  const ids = target.groupId
    ? items.filter((item) => item.groupId === target.groupId).map((item) => item.id)
    : [target.id];
  return items.some((item) => ids.includes(item.id) && !item.operations.move) ? [] : ids;
}

function moveItemsByIds(
  items: readonly GestureItem[],
  ids: readonly string[],
  delta: GesturePoint,
): GestureRectangles {
  assertFinite(delta.x, "Delta x");
  assertFinite(delta.y, "Delta y");
  const result = rectanglesFromItems(items);
  if (ids.length === 0 || (delta.x === 0 && delta.y === 0)) return result;
  if (items.some((item) => ids.includes(item.id) && !item.operations.move)) return result;

  const moving = items.filter((item) => ids.includes(item.id));
  const minimumX = Math.max(...moving.map((item) => Math.max(
    item.zone.x - item.rect.x,
    -(item.coordinateLimit ?? Number.POSITIVE_INFINITY) - item.rect.x,
  )));
  const maximumX = Math.min(...moving.map((item) => Math.min(
    item.zone.x + item.zone.width - item.rect.x - item.rect.width,
    (item.coordinateLimit ?? Number.POSITIVE_INFINITY) - item.rect.x,
  )));
  const minimumY = Math.max(...moving.map((item) => Math.max(
    item.zone.y - item.rect.y,
    -(item.coordinateLimit ?? Number.POSITIVE_INFINITY) - item.rect.y,
  )));
  const maximumY = Math.min(...moving.map((item) => Math.min(
    item.zone.y + item.zone.height - item.rect.y - item.rect.height,
    (item.coordinateLimit ?? Number.POSITIVE_INFINITY) - item.rect.y,
  )));
  if (minimumX > maximumX || minimumY > maximumY) {
    throw new RangeError("Gesture item zones cannot contain their initial rectangles");
  }
  const x = clamp(delta.x, minimumX, maximumX);
  const y = clamp(delta.y, minimumY, maximumY);
  for (const item of moving) {
    result[item.id] = {
      ...copyRect(item.rect),
      x: item.rect.x + x,
      y: item.rect.y + y,
    };
  }
  return result;
}

export function moveItemsByLogicalDelta(
  items: readonly GestureItem[],
  targetId: string,
  delta: GesturePoint,
): GestureRectangles {
  return moveItemsByIds(items, movedItemIds(items, targetId), delta);
}

export function moveItemIdsForSelection(
  items: readonly GestureItem[],
  targetIds: readonly string[],
): string[] {
  const selected = new Set(targetIds);
  const groupIds = new Set(
    items.flatMap((item) => selected.has(item.id) && item.groupId ? [item.groupId] : []),
  );
  const ids = items.flatMap((item) =>
    selected.has(item.id) || (item.groupId !== null && groupIds.has(item.groupId)) ? [item.id] : [],
  );
  return [...new Set(ids)];
}

export function moveItemsByLogicalDeltaForSelection(
  items: readonly GestureItem[],
  targetIds: readonly string[],
  delta: GesturePoint,
): GestureRectangles {
  return moveItemsByIds(items, moveItemIdsForSelection(items, targetIds), delta);
}

export function moveGesture(
  items: readonly GestureItem[],
  targetId: string,
  startClient: GesturePoint,
  currentClient: GesturePoint,
  viewport: GestureViewport,
): GestureRectangles {
  const start = clientToLogicalPoint(viewport, startClient);
  const current = clientToLogicalPoint(viewport, currentClient);
  return moveItemsByLogicalDelta(items, targetId, {
    x: current.x - start.x,
    y: current.y - start.y,
  });
}

export function moveGestureForSelection(
  items: readonly GestureItem[],
  targetIds: readonly string[],
  startClient: GesturePoint,
  currentClient: GesturePoint,
  viewport: GestureViewport,
): GestureRectangles {
  const start = clientToLogicalPoint(viewport, startClient);
  const current = clientToLogicalPoint(viewport, currentClient);
  return moveItemsByLogicalDeltaForSelection(items, targetIds, {
    x: current.x - start.x,
    y: current.y - start.y,
  });
}

interface ResizeAxes {
  readonly signX: -1 | 0 | 1;
  readonly signY: -1 | 0 | 1;
}

const resizeAxes: Record<GestureHandle, ResizeAxes> = {
  nw: { signX: -1, signY: -1 },
  n: { signX: 0, signY: -1 },
  ne: { signX: 1, signY: -1 },
  e: { signX: 1, signY: 0 },
  se: { signX: 1, signY: 1 },
  s: { signX: 0, signY: 1 },
  sw: { signX: -1, signY: 1 },
  w: { signX: -1, signY: 0 },
};

const handleAnchors: Record<GestureHandle, GesturePoint> = {
  nw: { x: 0, y: 0 },
  n: { x: 0.5, y: 0 },
  ne: { x: 1, y: 0 },
  e: { x: 1, y: 0.5 },
  se: { x: 1, y: 1 },
  s: { x: 0.5, y: 1 },
  sw: { x: 0, y: 1 },
  w: { x: 0, y: 0.5 },
};

export function gestureHandleCenter(rect: GestureRect, handle: GestureHandle): GesturePoint {
  assertRect(rect, "Handle rectangle");
  const anchor = handleAnchors[handle];
  return {
    x: rect.x + rect.width * anchor.x,
    y: rect.y + rect.height * anchor.y,
  };
}

function resizeItemInPlanAxes(
  item: GestureItem,
  handle: GestureHandle,
  delta: GesturePoint,
  lockRatio = false,
): GestureRect {
  if (!item.operations.resize) return copyRect(item.rect);
  if (lockRatio && !item.operations.ratioLockable) {
    throw new RangeError("This gesture item does not allow ratio locking");
  }
  assertRect(item.rect, "Item rectangle");
  assertRect(item.zone, "Item zone");
  assertPositive(item.minWidth, "Minimum width");
  assertPositive(item.minHeight, "Minimum height");
  assertFinite(delta.x, "Delta x");
  assertFinite(delta.y, "Delta y");
  const { signX, signY } = resizeAxes[handle];
  const zoneMaximumWidth = signX === 1
    ? item.zone.x + item.zone.width - item.rect.x
    : item.rect.x + item.rect.width - item.zone.x;
  const zoneMaximumHeight = signY === 1
    ? item.zone.y + item.zone.height - item.rect.y
    : item.rect.y + item.rect.height - item.zone.y;
  const maximumWidth = Math.min(zoneMaximumWidth, item.maxWidth ?? Number.POSITIVE_INFINITY);
  const maximumHeight = Math.min(zoneMaximumHeight, item.maxHeight ?? Number.POSITIVE_INFINITY);
  if (signX !== 0 && maximumWidth < item.minWidth) {
    throw new RangeError("Gesture zone is smaller than the item minimum width");
  }
  if (signY !== 0 && maximumHeight < item.minHeight) {
    throw new RangeError("Gesture zone is smaller than the item minimum height");
  }

  const desiredWidth = item.rect.width + signX * delta.x;
  const desiredHeight = item.rect.height + signY * delta.y;
  let width = item.rect.width;
  let height = item.rect.height;
  if (lockRatio && signX !== 0 && signY !== 0) {
    const minimumScale = Math.max(item.minWidth / item.rect.width, item.minHeight / item.rect.height);
    const maximumScale = Math.min(maximumWidth / item.rect.width, maximumHeight / item.rect.height);
    if (minimumScale > maximumScale) throw new RangeError("Ratio cannot fit inside the gesture zone");
    const requestedScale = Math.max(
      desiredWidth / item.rect.width,
      desiredHeight / item.rect.height,
    );
    const scale = clamp(requestedScale, minimumScale, maximumScale);
    width = item.rect.width * scale;
    height = item.rect.height * scale;
  } else {
    if (signX !== 0) width = clamp(desiredWidth, item.minWidth, maximumWidth);
    if (signY !== 0) height = clamp(desiredHeight, item.minHeight, maximumHeight);
  }

  return {
    x: signX === -1 ? item.rect.x + item.rect.width - width : item.rect.x,
    y: signY === -1 ? item.rect.y + item.rect.height - height : item.rect.y,
    width,
    height,
  };
}

function resizedRectAtRotation(
  item: GestureItem,
  handle: GestureHandle,
  width: number,
  height: number,
): GestureRect {
  const { signX, signY } = resizeAxes[handle];
  const center = contentGraphic.graphicRectCenter(item.rect);
  const { u, v } = contentGraphic.graphicRotationAxes(item.rotation ?? 0);
  const widthDelta = width - item.rect.width;
  const heightDelta = height - item.rect.height;
  const centerX = center.x + u.x * signX * widthDelta / 2 + v.x * signY * heightDelta / 2;
  const centerY = center.y + u.y * signX * widthDelta / 2 + v.y * signY * heightDelta / 2;
  return {
    x: centerX - width / 2,
    y: centerY - height / 2,
    width,
    height,
  };
}

function rectWithinGestureLimits(item: GestureItem, rect: GestureRect): boolean {
  const coordinateLimit = item.coordinateLimit ?? Number.POSITIVE_INFINITY;
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  return Number.isFinite(rect.x) && Number.isFinite(rect.y) &&
    Number.isFinite(right) && Number.isFinite(bottom) &&
    rect.x >= item.zone.x && rect.y >= item.zone.y &&
    right <= item.zone.x + item.zone.width && bottom <= item.zone.y + item.zone.height &&
    Math.abs(rect.x) <= coordinateLimit && Math.abs(rect.y) <= coordinateLimit;
}

export function resizeItemByLogicalDelta(
  item: GestureItem,
  handle: GestureHandle,
  delta: GesturePoint,
  lockRatio = false,
): GestureRect {
  if (!item.operations.resize) return copyRect(item.rect);
  const rotation = contentGraphic.normalizeGraphicRotation(item.rotation ?? 0);
  if (rotation === 0) return resizeItemInPlanAxes(item, handle, delta, lockRatio);
  resizeItemInPlanAxes(item, handle, { x: 0, y: 0 }, lockRatio);
  assertFinite(delta.x, "Delta x");
  assertFinite(delta.y, "Delta y");
  const { signX, signY } = resizeAxes[handle];
  const { u, v } = contentGraphic.graphicRotationAxes(rotation);
  const localDelta = {
    x: delta.x * u.x + delta.y * u.y,
    y: delta.x * v.x + delta.y * v.y,
  };
  if (localDelta.x === 0 && localDelta.y === 0) return copyRect(item.rect);
  const maximumWidth = item.maxWidth ?? Number.POSITIVE_INFINITY;
  const maximumHeight = item.maxHeight ?? Number.POSITIVE_INFINITY;
  const resize = (fraction: number): GestureRect => {
    if (fraction === 0) return copyRect(item.rect);
    const desiredWidth = item.rect.width + signX * localDelta.x * fraction;
    const desiredHeight = item.rect.height + signY * localDelta.y * fraction;
    let width = item.rect.width;
    let height = item.rect.height;
    if (lockRatio && signX !== 0 && signY !== 0) {
      const minimumScale = Math.max(item.minWidth / item.rect.width, item.minHeight / item.rect.height);
      const maximumScale = Math.min(maximumWidth / item.rect.width, maximumHeight / item.rect.height);
      const requestedScale = Math.max(
        desiredWidth / item.rect.width,
        desiredHeight / item.rect.height,
      );
      const scale = clamp(requestedScale, minimumScale, maximumScale);
      width = item.rect.width * scale;
      height = item.rect.height * scale;
    } else {
      if (signX !== 0) width = clamp(desiredWidth, item.minWidth, maximumWidth);
      if (signY !== 0) height = clamp(desiredHeight, item.minHeight, maximumHeight);
    }
    return resizedRectAtRotation(item, handle, width, height);
  };
  const direct = resize(1);
  if (rectWithinGestureLimits(item, direct)) return direct;
  let lower = 0;
  let upper = 1;
  let best = copyRect(item.rect);
  for (let iteration = 0; iteration < 48; iteration += 1) {
    const fraction = (lower + upper) / 2;
    const candidate = resize(fraction);
    if (rectWithinGestureLimits(item, candidate)) {
      best = candidate;
      lower = fraction;
    } else {
      upper = fraction;
    }
  }
  return best;
}

export function resizeItemAtLogicalPoint(
  item: GestureItem,
  handle: GestureHandle,
  pointer: GesturePoint,
  lockRatio = false,
): GestureRect {
  assertFinite(pointer.x, "Pointer x");
  assertFinite(pointer.y, "Pointer y");
  const center = contentGraphic.graphicRectCenter(item.rect);
  const start = contentGraphic.rotateGraphicPoint(
    gestureHandleCenter(item.rect, handle),
    center,
    item.rotation ?? 0,
  );
  return resizeItemByLogicalDelta(item, handle, {
    x: pointer.x - start.x,
    y: pointer.y - start.y,
  }, lockRatio);
}

export function resizeGesture(
  items: readonly GestureItem[],
  targetId: string,
  handle: GestureHandle,
  startClient: GesturePoint,
  currentClient: GesturePoint,
  viewport: GestureViewport,
  lockRatio = false,
): GestureRectangles {
  const item = items.find((candidate) => candidate.id === targetId);
  if (!item) throw new RangeError(`Unknown gesture item: ${targetId}`);
  const delta = clientDeltaToLogical(viewport, {
    x: currentClient.x - startClient.x,
    y: currentClient.y - startClient.y,
  });
  const result = rectanglesFromItems(items);
  result[targetId] = resizeItemByLogicalDelta(item, handle, delta, lockRatio);
  return result;
}

export interface GestureRotationState {
  readonly startRotation: number;
  readonly previousAngle: number;
  readonly turn: number;
  readonly rotation: number;
}

export interface GestureRotationSample {
  readonly rotation: number;
  readonly state: GestureRotationState;
}

function gesturePointerAngle(
  item: GestureItem,
  client: GesturePoint,
  viewport: GestureViewport,
): { readonly angle: number; readonly distance: number } {
  const center = contentGraphic.graphicRectCenter(item.rect);
  const point = clientToLogicalPoint(viewport, client);
  const x = point.x - center.x;
  const y = point.y - center.y;
  return {
    angle: Math.atan2(y, x) * 180 / Math.PI,
    distance: Math.hypot(x, y),
  };
}

export function createGestureRotation(
  item: GestureItem,
  startClient: GesturePoint,
  viewport: GestureViewport,
): GestureRotationState {
  const startRotation = contentGraphic.normalizeGraphicRotation(item.rotation ?? 0);
  return {
    startRotation,
    previousAngle: gesturePointerAngle(item, startClient, viewport).angle,
    turn: 0,
    rotation: startRotation,
  };
}

export function sampleGestureRotation(
  item: GestureItem,
  currentClient: GesturePoint,
  viewport: GestureViewport,
  state: GestureRotationState,
  shiftKey: boolean,
): GestureRotationSample {
  const pointer = gesturePointerAngle(item, currentClient, viewport);
  if (pointer.distance <= 1e-6) return { rotation: state.rotation, state };
  const turn = state.turn + contentGraphic.graphicSignedAngleDelta(
    pointer.angle,
    state.previousAngle,
  );
  const freeRotation = state.startRotation + turn;
  const rotation = contentGraphic.normalizeGraphicRotation(
    shiftKey ? Math.round(freeRotation / 15) * 15 : freeRotation,
  );
  return {
    rotation,
    state: {
      startRotation: state.startRotation,
      previousAngle: pointer.angle,
      turn,
      rotation,
    },
  };
}

export function gestureHandleCursor(
  handle: GestureHandle,
  rotation: number,
): CSSProperties["cursor"] {
  const { signX, signY } = resizeAxes[handle];
  const vector = contentGraphic.rotateGraphicPoint(
    { x: signX, y: signY },
    { x: 0, y: 0 },
    rotation,
  );
  const angle = ((Math.atan2(vector.y, vector.x) * 180 / Math.PI) % 180 + 180) % 180;
  const families = [0, 45, 90, 135] as const;
  const closest = families.reduce((best, candidate) => {
    const distance = Math.abs(angle - candidate);
    const bestDistance = Math.abs(angle - best);
    return Math.min(distance, 180 - distance) < Math.min(bestDistance, 180 - bestDistance)
      ? candidate
      : best;
  }, families[0]);
  const cursors: Record<number, CSSProperties["cursor"]> = {
    0: "ew-resize",
    45: "nwse-resize",
    90: "ns-resize",
    135: "nesw-resize",
  };
  return cursors[closest];
}
