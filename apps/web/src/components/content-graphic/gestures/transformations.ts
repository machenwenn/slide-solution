import type {
  GestureHandle,
  GestureItem,
  GesturePoint,
  GestureRect,
  GestureRectangles,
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

export function moveItemsByLogicalDeltaForSelection(
  items: readonly GestureItem[],
  targetIds: readonly string[],
  delta: GesturePoint,
): GestureRectangles {
  const selected = new Set(targetIds);
  const groupIds = new Set(
    items.flatMap((item) => selected.has(item.id) && item.groupId ? [item.groupId] : []),
  );
  const ids = items.flatMap((item) =>
    selected.has(item.id) || (item.groupId !== null && groupIds.has(item.groupId)) ? [item.id] : [],
  );
  return moveItemsByIds(items, [...new Set(ids)], delta);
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

export function resizeItemByLogicalDelta(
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

export function resizeItemAtLogicalPoint(
  item: GestureItem,
  handle: GestureHandle,
  pointer: GesturePoint,
  lockRatio = false,
): GestureRect {
  assertFinite(pointer.x, "Pointer x");
  assertFinite(pointer.y, "Pointer y");
  const start = gestureHandleCenter(item.rect, handle);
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
