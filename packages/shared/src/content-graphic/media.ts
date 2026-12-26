import { validateGraphicDocument, type GraphicContentDocument } from "./document";
import { graphicPaintOrder } from "./order";

export interface GraphicMediaReference {
  readonly elementId: string;
  readonly assetId: string;
}

export function graphicMediaReferences(
  input: GraphicContentDocument,
): GraphicMediaReference[] {
  const graphic = validateGraphicDocument(input);
  return graphicPaintOrder(graphic).flatMap((elementId) => {
    const element = graphic.elements[elementId];
    if (element?.kind !== "image" || element.assetId === null) return [];
    return [{ elementId, assetId: element.assetId }];
  });
}
