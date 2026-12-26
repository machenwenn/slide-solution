import type { GraphicContentDocument } from "./document";

export function graphicPaintOrder(graphic: GraphicContentDocument): string[] {
  if (graphic.schemaVersion === 2) return [...graphic.elementOrder];
  const images = graphic.elementOrder.filter((id) => graphic.elements[id]?.kind === "image");
  const texts = graphic.elementOrder.filter((id) => graphic.elements[id]?.kind === "text");
  return [...images, ...texts];
}

export function graphicHitTestOrder(graphic: GraphicContentDocument): string[] {
  return graphicPaintOrder(graphic).reverse();
}
