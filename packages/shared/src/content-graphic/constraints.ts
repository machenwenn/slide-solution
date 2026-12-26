import {
  GRAPHIC_COORDINATE_LIMIT,
  GRAPHIC_DIMENSION_LIMIT,
  type GraphicRect,
} from "./schema";
import type { GraphicContentDocument } from "./document";

export const GRAPHIC_COLUMN_LAYOUT = {
  leftX: 80,
  rightX: 840,
  y: 232,
  width: 680,
  height: 600,
} as const;

export const GRAPHIC_TECHNICAL_ZONE: GraphicRect = {
  x: -GRAPHIC_COORDINATE_LIMIT,
  y: -GRAPHIC_COORDINATE_LIMIT,
  width: GRAPHIC_COORDINATE_LIMIT * 2 + GRAPHIC_DIMENSION_LIMIT,
  height: GRAPHIC_COORDINATE_LIMIT * 2 + GRAPHIC_DIMENSION_LIMIT,
};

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

export function getElementConstraints(
  graphic: GraphicContentDocument,
  elementId: string,
): GraphicElementConstraints {
  const element = graphic.elements[elementId];
  if (!element) {
    throw new RangeError(`Unknown graphic element: ${elementId}`);
  }
  const minimum = GRAPHIC_ROLE_MINIMUMS[element.role];
  let groupId: string | null = null;
  if (graphic.schemaVersion === 1) {
    groupId = graphic.preset === "quote" ? "quote-group" : null;
  } else {
    for (const candidate of Object.values(graphic.elements)) {
      if (candidate.kind !== "text" || !candidate.linkedQuote) continue;
      const link = candidate.linkedQuote;
      if (link.quoteId === elementId || link.attributionId === elementId) {
        groupId = `quote:${link.quoteId}:${link.attributionId}`;
        break;
      }
    }
  }

  return {
    id: element.id,
    zone: { ...GRAPHIC_TECHNICAL_ZONE },
    minWidth: minimum.width,
    minHeight: minimum.height,
    groupId,
    operations: {
      move: true,
      resize: true,
      ratioLockable: element.kind === "image",
    },
  };
}
