import type {
  GestureCorner,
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
  const scaleX = content.width / logicalSize.width;
  const scaleY = content.height / logicalSize.height;
  if (Math.abs(scaleX - scaleY) > 1e-9) {
    throw new RangeError("Displayed content must preserve the logical aspect ratio");
  }
  return { x: scaleX, y: scaleY };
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

export function moveItemsByLogicalDelta(
  items: readonly GestureItem[],
  targetId: string,
  delta: GesturePoint,
): GestureRectangles {
  assertFinite(delta.x, "Delta x");
  assertFinite(delta.y, "Delta y");
  const ids = movedItemIds(items, targetId);
  const result = rectanglesFromItems(items);
  if (ids.length === 0 || (delta.x === 0 && delta.y === 0)) return result;

  const moving = items.filter((item) => ids.includes(item.id));
  const minimumX = Math.max(...moving.map((item) => item.zone.x - item.rect.x));
  const maximumX = Math.min(
    ...moving.map((item) => item.zone.x + item.zone.width - item.rect.x - item.rect.width),
  );
  const minimumY = Math.max(...moving.map((item) => item.zone.y - item.rect.y));
  const maximumY = Math.min(
    ...moving.map((item) => item.zone.y + item.zone.height - item.rect.y - item.rect.height),
  );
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

interface ResizeAxes {
  readonly anchor: GesturePoint;
  readonly signX: 1 | -1;
  readonly signY: 1 | -1;
}

function resizeAxes(rect: GestureRect, corner: GestureCorner): ResizeAxes {
  switch (corner) {
    case "se":
      return { anchor: { x: rect.x, y: rect.y }, signX: 1, signY: 1 };
    case "ne":
      return { anchor: { x: rect.x, y: rect.y + rect.height }, signX: 1, signY: -1 };
    case "sw":
      return { anchor: { x: rect.x + rect.width, y: rect.y }, signX: -1, signY: 1 };
    case "nw":
      return {
        anchor: { x: rect.x + rect.width, y: rect.y + rect.height },
        signX: -1,
        signY: -1,
      };
  }
}

export function resizeItemAtLogicalPoint(
  item: GestureItem,
  corner: GestureCorner,
  pointer: GesturePoint,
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
  assertFinite(pointer.x, "Pointer x");
  assertFinite(pointer.y, "Pointer y");
  const { anchor, signX, signY } = resizeAxes(item.rect, corner);
  const maximumWidth = signX === 1 ? item.zone.x + item.zone.width - anchor.x : anchor.x - item.zone.x;
  const maximumHeight = signY === 1 ? item.zone.y + item.zone.height - anchor.y : anchor.y - item.zone.y;
  if (maximumWidth < item.minWidth || maximumHeight < item.minHeight) {
    throw new RangeError("Gesture zone is smaller than the item minimums");
  }

  const desiredWidth = (pointer.x - anchor.x) * signX;
  const desiredHeight = (pointer.y - anchor.y) * signY;
  let width: number;
  let height: number;
  if (lockRatio) {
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
    width = clamp(desiredWidth, item.minWidth, maximumWidth);
    height = clamp(desiredHeight, item.minHeight, maximumHeight);
  }

  return {
    x: signX === 1 ? anchor.x : anchor.x - width,
    y: signY === 1 ? anchor.y : anchor.y - height,
    width,
    height,
  };
}

export function resizeGesture(
  items: readonly GestureItem[],
  targetId: string,
  corner: GestureCorner,
  startClient: GesturePoint,
  currentClient: GesturePoint,
  viewport: GestureViewport,
  lockRatio = false,
): GestureRectangles {
  const item = items.find((candidate) => candidate.id === targetId);
  if (!item) throw new RangeError(`Unknown gesture item: ${targetId}`);
  clientToLogicalPoint(viewport, startClient);
  const pointer = clientToLogicalPoint(viewport, currentClient);
  const result = rectanglesFromItems(items);
  result[targetId] = resizeItemAtLogicalPoint(item, corner, pointer, lockRatio);
  return result;
}
