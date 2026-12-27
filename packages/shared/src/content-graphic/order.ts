import type { GraphicContentV2 } from "./document-v2";
import type { GraphicContentDocument } from "./document";

export type GraphicLayerCommand = "front" | "back" | "forward" | "backward";

export function graphicPaintOrder(graphic: GraphicContentDocument): string[] {
  if (graphic.schemaVersion === 2) return [...graphic.elementOrder];
  const images = graphic.elementOrder.filter((id) => graphic.elements[id]?.kind === "image");
  const texts = graphic.elementOrder.filter((id) => graphic.elements[id]?.kind === "text");
  return [...images, ...texts];
}

export function graphicHitTestOrder(graphic: GraphicContentDocument): string[] {
  return graphicPaintOrder(graphic).reverse();
}

function sameOrder(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function selectedMembers(order: readonly string[], selectedIds: readonly string[]): Set<string> {
  const available = new Set(order);
  return new Set(selectedIds.filter((id) => available.has(id)));
}

export function reorderGraphicLayerOrder(
  order: readonly string[],
  selectedIds: readonly string[],
  command: GraphicLayerCommand,
): string[] {
  const selected = selectedMembers(order, selectedIds);
  if (selected.size === 0) return [...order];
  if (command === "front" || command === "back") {
    const moving = order.filter((id) => selected.has(id));
    const remaining = order.filter((id) => !selected.has(id));
    return command === "front" ? [...remaining, ...moving] : [...moving, ...remaining];
  }
  const next = [...order];
  if (command === "forward") {
    for (let index = next.length - 2; index >= 0; index -= 1) {
      if (selected.has(next[index] as string) && !selected.has(next[index + 1] as string)) {
        [next[index], next[index + 1]] = [next[index + 1] as string, next[index] as string];
      }
    }
  } else {
    for (let index = 1; index < next.length; index += 1) {
      if (selected.has(next[index] as string) && !selected.has(next[index - 1] as string)) {
        [next[index], next[index - 1]] = [next[index - 1] as string, next[index] as string];
      }
    }
  }
  return next;
}

export function moveGraphicLayerOrderToVisualIndex(
  order: readonly string[],
  selectedIds: readonly string[],
  visualIndex: number,
): string[] {
  const selected = selectedMembers(order, selectedIds);
  if (selected.size === 0 || !Number.isFinite(visualIndex)) return [...order];
  const moving = order.filter((id) => selected.has(id));
  const remaining = order.filter((id) => !selected.has(id));
  const normalizedIndex = Math.min(remaining.length, Math.max(0, Math.trunc(visualIndex)));
  const modelIndex = remaining.length - normalizedIndex;
  return [
    ...remaining.slice(0, modelIndex),
    ...moving,
    ...remaining.slice(modelIndex),
  ];
}

export function reorderGraphicElements<T extends GraphicContentV2>(
  graphic: T,
  selectedIds: readonly string[],
  command: GraphicLayerCommand,
): T {
  const elementOrder = reorderGraphicLayerOrder(graphic.elementOrder, selectedIds, command);
  return sameOrder(graphic.elementOrder, elementOrder) ? graphic : { ...graphic, elementOrder };
}

export function moveGraphicElementsToVisualIndex<T extends GraphicContentV2>(
  graphic: T,
  selectedIds: readonly string[],
  visualIndex: number,
): T {
  const elementOrder = moveGraphicLayerOrderToVisualIndex(
    graphic.elementOrder,
    selectedIds,
    visualIndex,
  );
  return sameOrder(graphic.elementOrder, elementOrder) ? graphic : { ...graphic, elementOrder };
}

export function canReorderGraphicElements(
  graphic: GraphicContentV2,
  selectedIds: readonly string[],
  command: GraphicLayerCommand,
): boolean {
  return reorderGraphicElements(graphic, selectedIds, command) !== graphic;
}
