import { imageGeometry } from "@slide-solution/shared";
import type { contentGraphic } from "@slide-solution/shared";
import type { GraphicMediaSource, GraphicRect } from "./types";

export interface GraphicImageLayout {
  readonly frame: GraphicRect;
  readonly image: GraphicRect;
}

export function computeGraphicImageLayout(
  element: contentGraphic.GraphicImageElement,
  frame: GraphicRect,
  source: Pick<GraphicMediaSource, "width" | "height">,
): GraphicImageLayout {
  const sourceSize = { width: source.width, height: source.height };
  const placement = imageGeometry.placeImage(
    sourceSize,
    { x: 0, y: 0, width: frame.width, height: frame.height },
    element.fit,
    element.focal,
  );
  const normalized = imageGeometry.sourceRectToNormalized(placement.source, sourceSize);
  const crop = imageGeometry.normalizedRectToSource(normalized, sourceSize);
  return {
    frame: { ...frame },
    image: {
      x: placement.destination.x - crop.x * placement.scale,
      y: placement.destination.y - crop.y * placement.scale,
      width: source.width * placement.scale,
      height: source.height * placement.scale,
    },
  };
}
