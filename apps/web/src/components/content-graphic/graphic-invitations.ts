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
  readonly padding?: number;
  readonly handleMargin?: number;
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
    return rect ? [expandedBounds(rect, rotationOf(graphic, id, options), handleMargin)] : [];
  });
  const placements: GraphicInvitationPlacement[] = [];
  const placedBounds: GraphicRect[] = [];

  for (const id of order) {
    const element = graphic.elements[id];
    const elementRect = rectOf(graphic, id, options);
    if (!element || !elementRect || !isEmpty(element) || selected.has(id) || options.editingElementId === id) continue;
    const width = Math.min(options.maxWidth ?? 420, elementRect.width - padding * 2);
    const height = Math.min(options.maxHeight ?? 64, elementRect.height - padding * 2);
    if (width < 40 || height < 32) continue;
    const rotation = rotationOf(graphic, id, options);
    const placement = candidates(elementRect, width, height, padding).find((rect) => {
      const rotated = candidateBounds(rect, elementRect, rotation);
      return !visibleBounds.some((blocker) => intersects(rotated, blocker)) &&
        !selectedBounds.some((blocker) => intersects(rotated, blocker)) &&
        !placedBounds.some((blocker) => intersects(rotated, blocker));
    });
    if (!placement) continue;
    placements.push({ id, kind: element.kind, elementRect, rect: placement, rotation });
    placedBounds.push(candidateBounds(placement, elementRect, rotation));
  }
  return placements;
}
