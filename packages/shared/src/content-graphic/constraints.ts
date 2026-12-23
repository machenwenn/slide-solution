import type { GraphicContentV1, GraphicRect } from "./schema";

export const GRAPHIC_SURFACE_MARGIN = 64;
export const GRAPHIC_COLUMN_LAYOUT = {
  leftX: 80,
  rightX: 840,
  y: 232,
  width: 680,
  height: 600,
} as const;

export const GRAPHIC_ROLE_MINIMUMS = {
  title: { width: 240, height: 64 },
  subtitle: { width: 240, height: 48 },
  text: { width: 160, height: 80 },
  quote: { width: 240, height: 80 },
  attribution: { width: 160, height: 48 },
  image: { width: 120, height: 80 },
} as const;

export interface GraphicElementConstraints {
  readonly id: string;
  readonly zone: GraphicRect;
  readonly minWidth: number;
  readonly minHeight: number;
  readonly groupId: string | null;
  readonly operations: {
    readonly move: boolean;
    readonly resize: boolean;
    readonly ratioLockable: boolean;
  };
}

const surfaceZone: GraphicRect = {
  x: GRAPHIC_SURFACE_MARGIN,
  y: GRAPHIC_SURFACE_MARGIN,
  width: 1600 - GRAPHIC_SURFACE_MARGIN * 2,
  height: 900 - GRAPHIC_SURFACE_MARGIN * 2,
};

function columnZone(side: "left" | "right"): GraphicRect {
  const x = side === "left" ? GRAPHIC_COLUMN_LAYOUT.leftX : GRAPHIC_COLUMN_LAYOUT.rightX;
  return {
    x: x - 16,
    y: GRAPHIC_COLUMN_LAYOUT.y - 40,
    width: GRAPHIC_COLUMN_LAYOUT.width + 32,
    height: GRAPHIC_COLUMN_LAYOUT.height + 80,
  };
}

export function getElementConstraints(
  graphic: GraphicContentV1,
  elementId: string,
): GraphicElementConstraints {
  const element = graphic.elements[elementId];
  if (!element) {
    throw new RangeError(`Unknown graphic element: ${elementId}`);
  }
  const minimum = GRAPHIC_ROLE_MINIMUMS[element.role];
  let zone = surfaceZone;
  let groupId: string | null = null;
  let resize = true;

  if (graphic.preset === "quote") {
    groupId = "quote-group";
    resize = false;
  } else if (graphic.preset === "text-image" && element.role !== "title") {
    const imageOnLeft = graphic.imageSide === "left";
    const elementOnLeft = element.kind === "image" ? imageOnLeft : !imageOnLeft;
    zone = columnZone(elementOnLeft ? "left" : "right");
  }

  return {
    id: element.id,
    zone: { ...zone },
    minWidth: minimum.width,
    minHeight: minimum.height,
    groupId,
    operations: {
      move: true,
      resize,
      ratioLockable: element.kind === "image",
    },
  };
}
