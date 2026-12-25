import type { GraphicContentV1 } from "./schema";

export function graphicPaintOrder(graphic: GraphicContentV1): string[] {
  const images = graphic.elementOrder.filter((id) => graphic.elements[id]?.kind === "image");
  const texts = graphic.elementOrder.filter((id) => graphic.elements[id]?.kind === "text");
  return [...images, ...texts];
}

export function graphicHitTestOrder(graphic: GraphicContentV1): string[] {
  return graphicPaintOrder(graphic).reverse();
}
