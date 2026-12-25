// Grid column breakpoints (pure, unit-tested). The input is the usable grid
// width in CSS pixels, measured after padding and scrollbar. Tracks are
// equal minmax(0, 1fr) columns in row-major order, capped at five columns on
// large and ultrawide displays; the last row stays left-aligned and
// incomplete instead of stretching a single remaining tile.

export const GRID_MAX_COLUMNS = 5;

export function gridColumnCount(usableWidth: number): number {
  if (usableWidth < 480) return 1;
  if (usableWidth < 760) return 2;
  if (usableWidth < 1040) return 3;
  if (usableWidth < 1360) return 4;
  return GRID_MAX_COLUMNS;
}
