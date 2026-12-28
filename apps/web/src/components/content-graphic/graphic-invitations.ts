import { contentGraphic } from "@slide-solution/shared";
import { graphicElementText } from "../../lib/graphic-editing";

type GraphicContentDocument = contentGraphic.GraphicContentDocument;
type GraphicRect = contentGraphic.GraphicRect;

export interface GraphicInvitationPlacement {
  readonly id: string;
  readonly kind: "text" | "image";
  readonly elementRect: GraphicRect;
  readonly rect: GraphicRect;
  readonly rotation: number;
}

interface InvitationOptions {
  readonly selectedElementIds?: readonly string[];
  readonly editingElementId?: string | null;
  readonly temporaryRects?: Readonly<Record<string, GraphicRect>>;
  readonly temporaryRotations?: Readonly<Record<string, number>>;
  readonly maxWidth?: number;
  readonly maxHeight?: number;
  readonly minWidth?: number;
  readonly minHeight?: number;
  readonly padding?: number;
  readonly handleMargin?: number;
  readonly rotationOffset?: number;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

function rotationOf(graphic: GraphicContentDocument, id: string, options: InvitationOptions): number {
  if (options.temporaryRotations?.[id] !== undefined) return options.temporaryRotations[id];
  const element = graphic.elements[id];
  return element && "rotation" in element && typeof element.rotation === "number" ? element.rotation : 0;
}

function rectOf(graphic: GraphicContentDocument, id: string, options: InvitationOptions): GraphicRect | null {
  const temporary = options.temporaryRects?.[id];
  if (temporary) return temporary;
  return graphic.elements[id]?.rect ?? null;
}

function isEmpty(element: contentGraphic.GraphicElement): boolean {
  return element.kind === "text"
    ? graphicElementText(element).trim().length === 0
    : element.assetId === null;
}

function isVisible(element: contentGraphic.GraphicElement): boolean {
  return !isEmpty(element);
}

function intersects(a: GraphicRect, b: GraphicRect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function bounds(points: readonly Point[]): GraphicRect {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const right = Math.max(...xs);
  const bottom = Math.max(...ys);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function candidateBounds(rect: GraphicRect, elementRect: GraphicRect, rotation: number): GraphicRect {
  if (rotation === 0) return rect;
  const center = contentGraphic.graphicRectCenter(elementRect);
  return bounds(contentGraphic.graphicRectCorners(rect).map((point) =>
    contentGraphic.rotateGraphicPoint(point, center, rotation),
  ));
}

function expandedBounds(rect: GraphicRect, rotation: number, margin: number): GraphicRect {
  const rotated = contentGraphic.graphicRotatedBounds(rect, rotation);
  return {
    x: rotated.x - margin,
    y: rotated.y - margin,
    width: rotated.width + margin * 2,
    height: rotated.height + margin * 2,
  };
}

function selectionHandleBounds(
  rect: GraphicRect,
  rotation: number,
  margin: number,
  rotationOffset: number,
): GraphicRect[] {
  const center = contentGraphic.graphicRectCenter(rect);
  const anchors = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width / 2, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height / 2 },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x + rect.width / 2, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height / 2 },
  ];
  const points = anchors.map((point) => contentGraphic.rotateGraphicPoint(point, center, rotation));
  const north = points[1] ?? center;
  const x = north.x - center.x;
  const y = north.y - center.y;
  const distance = Math.hypot(x, y);
  const rotationPoint = distance === 0
    ? { x: north.x, y: north.y - rotationOffset }
    : { x: north.x + x / distance * rotationOffset, y: north.y + y / distance * rotationOffset };
  return [...points, rotationPoint].map((point) => ({
    x: point.x - margin,
    y: point.y - margin,
    width: margin * 2,
    height: margin * 2,
  }));
}

function candidates(rect: GraphicRect, width: number, height: number, padding: number): GraphicRect[] {
  const left = rect.x + padding;
  const right = rect.x + rect.width - width - padding;
  const top = rect.y + padding;
  const bottom = rect.y + rect.height - height - padding;
  return [
    { x: left, y: top, width, height },
    { x: right, y: top, width, height },
    { x: left, y: bottom, width, height },
    { x: right, y: bottom, width, height },
    { x: rect.x + (rect.width - width) / 2, y: rect.y + (rect.height - height) / 2, width, height },
  ];
}

export function graphicInvitationPlacements(
  graphic: GraphicContentDocument,
  options: InvitationOptions = {},
): GraphicInvitationPlacement[] {
  const padding = options.padding ?? 16;
  const handleMargin = options.handleMargin ?? 48;
  const rotationOffset = options.rotationOffset ?? 96;
  const selected = new Set(options.selectedElementIds ?? []);
  const readingOrder = graphic.schemaVersion === 2 ? graphic.readingOrder : graphic.elementOrder;
  const order = [...new Set([...readingOrder, ...contentGraphic.graphicPaintOrder(graphic)])];
  const visibleBounds = order.flatMap((id) => {
    if (selected.has(id)) return [];
    const element = graphic.elements[id];
    const rect = rectOf(graphic, id, options);
    return element && rect && isVisible(element)
      ? [contentGraphic.graphicRotatedBounds(rect, rotationOf(graphic, id, options))]
      : [];
  });
  const selectedBounds = [...selected].flatMap((id) => {
    const rect = rectOf(graphic, id, options);
    return rect
      ? [{ id, bounds: expandedBounds(rect, rotationOf(graphic, id, options), handleMargin) }]
      : [];
  });
  const placements: GraphicInvitationPlacement[] = [];
  const placedBounds: GraphicRect[] = [];

  for (const id of order) {
    const element = graphic.elements[id];
    const elementRect = rectOf(graphic, id, options);
    if (!element || !elementRect || !isEmpty(element) || options.editingElementId === id) continue;
    const width = Math.min(
      options.maxWidth ?? 420,
      Math.max(options.minWidth ?? 40, elementRect.width - padding * 2),
    );
    const height = Math.min(
      options.maxHeight ?? 64,
      Math.max(options.minHeight ?? 32, elementRect.height - padding * 2),
    );
    if (width <= 0 || height <= 0) continue;
    const rotation = rotationOf(graphic, id, options);
    const ownHandleBounds = selected.has(id)
      ? selectionHandleBounds(elementRect, rotation, handleMargin, rotationOffset)
      : [];
    const candidateRects = candidates(elementRect, width, height, padding);
    const available = (rect: GraphicRect, ignoreOwnHandles: boolean): boolean => {
      const rotated = candidateBounds(rect, elementRect, rotation);
      return !visibleBounds.some((blocker) => intersects(rotated, blocker)) &&
        !selectedBounds.some((blocker) => blocker.id !== id && intersects(rotated, blocker.bounds)) &&
        (ignoreOwnHandles || !ownHandleBounds.some((blocker) => intersects(rotated, blocker))) &&
        !placedBounds.some((blocker) => intersects(rotated, blocker));
    };
    const center = candidateRects[4];
    const placement = candidateRects.find((rect) => available(rect, false)) ??
      (selected.has(id) && center
        ? [center, ...candidateRects.slice(0, 4)].find((rect) => available(rect, true))
        : undefined);
    if (!placement) continue;
    placements.push({ id, kind: element.kind, elementRect, rect: placement, rotation });
    placedBounds.push(candidateBounds(placement, elementRect, rotation));
  }
  return placements;
}
