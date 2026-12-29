import type { MediaPickerDescriptor } from "./types";

// Justified-row layout for the media library grid. Images keep their aspect
// ratio; rows are filled to the container width by solving a common row
// height. Pure functions, unit-tested without a DOM.

export interface GridLayoutItem {
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
  readonly row: number;
}

export interface GridLayoutRow {
  readonly items: readonly GridLayoutItem[];
  readonly height: number;
}

export interface GridLayoutOptions {
  readonly containerWidth: number;
  readonly gap: number;
  readonly targetRowHeight: number;
  readonly minRowHeight: number;
  readonly maxRowHeight: number;
  readonly maxItemWidth: number;
}

export const DESKTOP_LAYOUT: GridLayoutOptions = {
  containerWidth: 0,
  gap: 8,
  targetRowHeight: 146,
  minRowHeight: 100,
  maxRowHeight: 190,
  maxItemWidth: 340,
};

export const MOBILE_LAYOUT: GridLayoutOptions = {
  containerWidth: 0,
  gap: 8,
  targetRowHeight: 108,
  minRowHeight: 80,
  maxRowHeight: 145,
  maxItemWidth: 340,
};

// Clamp the aspect ratio so extreme panoramas and tall portraits do not
// produce unusable tile shapes. Unknown dimensions fall back to a square.
export function aspectRatio(image: Pick<MediaPickerDescriptor, "width" | "height">): number {
  if (
    !Number.isSafeInteger(image.width) || image.width <= 0 ||
    !Number.isSafeInteger(image.height) || image.height <= 0
  ) {
    return 1;
  }
  const ratio = image.width / image.height;
  return Math.min(2.4, Math.max(0.55, ratio));
}

// Compute the justified height for a row of the given ratios at the given
// container width. Returns null when the row cannot be laid out.
function justifiedHeight(
  ratios: readonly number[],
  containerWidth: number,
  gap: number,
): number | null {
  if (ratios.length === 0 || containerWidth <= 0) return null;
  const ratioSum = ratios.reduce((sum, r) => sum + r, 0);
  if (ratioSum <= 0) return null;
  const available = containerWidth - (ratios.length - 1) * gap;
  if (available <= 0) return null;
  return available / ratioSum;
}

// Lay out images into justified rows. Rows are filled until their computed
// height drops to the target; the closer of the two nearest break points is
// chosen. The last row keeps its computed height (clamped) and is aligned
// left rather than stretched to fill the width.
export function computeGridLayout(
  images: readonly Pick<MediaPickerDescriptor, "assetId" | "width" | "height">[],
  options: GridLayoutOptions,
): GridLayoutRow[] {
  const { containerWidth, gap, targetRowHeight, minRowHeight, maxRowHeight, maxItemWidth } = options;
  if (images.length === 0 || containerWidth <= 0) return [];

  const rows: GridLayoutRow[] = [];
  let current: { assetId: string; ratio: number }[] = [];

  const flushRow = (isLast: boolean) => {
    if (current.length === 0) return;
    const ratios = current.map((item) => item.ratio);
    const computed = justifiedHeight(ratios, containerWidth, gap) ?? targetRowHeight;
    // Last row: keep the computed height (clamped to max) so items are not
    // stretched. Other rows: clamp into the usual band.
    const height = isLast
      ? Math.min(computed, maxRowHeight)
      : Math.min(maxRowHeight, Math.max(minRowHeight, computed));

    const items: GridLayoutItem[] = current.map((item) => {
      const width = Math.min(maxItemWidth, Math.min(containerWidth, item.ratio * height));
      return {
        assetId: item.assetId,
        width: Math.round(width),
        height: Math.round(height),
        row: rows.length,
      };
    });
    rows.push({ items, height: Math.round(height) });
    current = [];
  };

  for (const image of images) {
    const ratio = aspectRatio(image);
    current.push({ assetId: image.assetId, ratio });

    const ratios = current.map((item) => item.ratio);
    const height = justifiedHeight(ratios, containerWidth, gap);
    if (height === null) continue;

    // Keep filling while the row is taller than the target. Once the height
    // drops to the target, compare the two nearest break points: with the
    // latest image and without it. Choose the closer to the target.
    if (height <= targetRowHeight && current.length > 1) {
      const withoutLast = justifiedHeight(ratios.slice(0, -1), containerWidth, gap);
      if (withoutLast !== null) {
        const withDiff = Math.abs(height - targetRowHeight);
        const withoutDiff = Math.abs(withoutLast - targetRowHeight);
        if (withoutDiff < withDiff) {
          const last = current.pop();
          flushRow(false);
          if (last) current.push(last);
          continue;
        }
      }
      flushRow(false);
    }
  }
  flushRow(true);
  return rows;
}
