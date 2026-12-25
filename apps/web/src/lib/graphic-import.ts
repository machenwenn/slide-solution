import type { contentGraphic } from "@slide-solution/shared";

type GraphicContentV1 = contentGraphic.GraphicContentV1;
type GraphicImageElement = contentGraphic.GraphicImageElement;

export type GraphicImagePatch = Partial<Pick<GraphicImageElement, "assetId" | "alt" | "fit" | "focal">>;

export function patchGraphicImageElement(
  graphic: GraphicContentV1,
  elementId: string,
  patch: GraphicImagePatch,
): GraphicContentV1 {
  const element = graphic.elements[elementId];
  if (element?.kind !== "image") throw new RangeError(`Unknown image element: ${elementId}`);
  return {
    ...graphic,
    elements: { ...graphic.elements, [elementId]: { ...element, ...patch } },
  };
}

export function associateGraphicImage(
  graphic: GraphicContentV1,
  elementId: string,
  assetId: string,
): GraphicContentV1 {
  return patchGraphicImageElement(graphic, elementId, {
    assetId,
    focal: { x: 0.5, y: 0.5 },
    alt: "",
  });
}

export function removeGraphicImage(
  graphic: GraphicContentV1,
  elementId: string,
): GraphicContentV1 {
  return patchGraphicImageElement(graphic, elementId, { assetId: null });
}

export function importResponseIsCurrent(input: {
  readonly mounted: boolean;
  readonly generation: number;
  readonly currentGeneration: number;
  readonly target: string;
  readonly currentTarget: string;
}): boolean {
  return input.mounted &&
    input.generation === input.currentGeneration &&
    input.target === input.currentTarget;
}
