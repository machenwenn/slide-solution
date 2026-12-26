import type { contentGraphic } from "@slide-solution/shared";

type GraphicContentDocument = contentGraphic.GraphicContentDocument;
type GraphicImageElement = contentGraphic.GraphicImageElement;

export type GraphicImagePatch = Partial<Pick<GraphicImageElement, "assetId" | "alt" | "fit" | "focal">>;

export function patchGraphicImageElement<T extends GraphicContentDocument>(
  graphic: T,
  elementId: string,
  patch: GraphicImagePatch,
): T {
  const element = graphic.elements[elementId];
  if (element?.kind !== "image") throw new RangeError(`Unknown image element: ${elementId}`);
  return {
    ...graphic,
    elements: { ...graphic.elements, [elementId]: { ...element, ...patch } },
  };
}

export function associateGraphicImage<T extends GraphicContentDocument>(
  graphic: T,
  elementId: string,
  assetId: string,
): T {
  return patchGraphicImageElement(graphic, elementId, {
    assetId,
    focal: { x: 0.5, y: 0.5 },
    alt: "",
  });
}

export function removeGraphicImage<T extends GraphicContentDocument>(
  graphic: T,
  elementId: string,
): T {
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
