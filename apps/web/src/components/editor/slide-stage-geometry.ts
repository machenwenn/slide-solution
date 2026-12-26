// Shared 16:9 stage geometry (pure, unit-tested). Every slide type renders
// inside the same outer frame: a 1px border wraps a 16:9 content box, so the
// classic 1280×720 canvas and the graphic renderer measure the exact same
// inner rectangle. The frame grows by the border width on each edge; the
// content box keeps the 16:9 ratio at any size, including fractional scales.

export const STAGE_REFERENCE_WIDTH = 1280;
export const STAGE_REFERENCE_HEIGHT = 720;
export const STAGE_FRAME_BORDER = 1;
export const STAGE_EDITING_GUTTER = 24;

export interface StageBox {
  readonly width: number;
  readonly height: number;
}

export interface StageGeometry {
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly contentWidth: number;
  readonly contentHeight: number;
  readonly scale: number;
}

export function computeStageGeometry(box: StageBox, gutter = 0): StageGeometry {
  const availableWidth = Math.max(0, box.width - 2 * STAGE_FRAME_BORDER - 2 * gutter);
  const availableHeight = Math.max(0, box.height - 2 * STAGE_FRAME_BORDER - 2 * gutter);
  const contentWidth = Math.max(0, Math.min(availableWidth, (availableHeight * 16) / 9));
  const contentHeight = (contentWidth * 9) / 16;
  return {
    frameWidth: contentWidth + 2 * STAGE_FRAME_BORDER,
    frameHeight: contentHeight + 2 * STAGE_FRAME_BORDER,
    contentWidth,
    contentHeight,
    scale: contentWidth / STAGE_REFERENCE_WIDTH,
  };
}
