import { describe, expect, it } from "vitest";
import {
  computeStageGeometry,
  STAGE_FRAME_BORDER,
  STAGE_REFERENCE_WIDTH,
} from "./slide-stage-geometry";

describe("computeStageGeometry", () => {
  it("keeps the content box at 16:9 and grows the frame by the border", () => {
    const g = computeStageGeometry({ width: 1282, height: 722 });
    expect(g.contentWidth).toBeCloseTo(1280, 6);
    expect(g.contentHeight).toBeCloseTo(720, 6);
    expect(g.frameWidth).toBeCloseTo(1280 + 2 * STAGE_FRAME_BORDER, 6);
    expect(g.frameHeight).toBeCloseTo(720 + 2 * STAGE_FRAME_BORDER, 6);
    expect(g.scale).toBeCloseTo(1, 6);
  });

  it("fits against width when the container is wide", () => {
    const g = computeStageGeometry({ width: 1002, height: 2000 });
    expect(g.contentWidth).toBeCloseTo(1000, 6);
    expect(g.contentHeight).toBeCloseTo(562.5, 6);
    expect(g.contentWidth / g.contentHeight).toBeCloseTo(16 / 9, 6);
  });

  it("fits against height when the container is tall-narrow", () => {
    const g = computeStageGeometry({ width: 2000, height: 902 });
    expect(g.contentHeight).toBeCloseTo(900, 6);
    expect(g.contentWidth).toBeCloseTo(1600, 6);
    expect(g.contentWidth / g.contentHeight).toBeCloseTo(16 / 9, 6);
  });

  it("derives the classic scale from the content box, not the frame", () => {
    const g = computeStageGeometry({ width: 642, height: 400 });
    expect(g.scale).toBeCloseTo(g.contentWidth / STAGE_REFERENCE_WIDTH, 9);
    expect(g.scale).toBeLessThan(642 / STAGE_REFERENCE_WIDTH);
  });

  it("returns a zero geometry for an empty or tiny box", () => {
    for (const box of [
      { width: 0, height: 0 },
      { width: 2, height: 2 },
      { width: -10, height: 500 },
    ]) {
      const g = computeStageGeometry(box);
      expect(g.contentWidth).toBe(0);
      expect(g.contentHeight).toBe(0);
      expect(g.scale).toBe(0);
    }
  });

  it("preserves the ratio at fractional sizes", () => {
    const g = computeStageGeometry({ width: 333.3, height: 222.2 });
    expect(g.contentWidth / g.contentHeight).toBeCloseTo(16 / 9, 6);
    expect(g.frameWidth - g.contentWidth).toBeCloseTo(2 * STAGE_FRAME_BORDER, 6);
    expect(g.frameHeight - g.contentHeight).toBeCloseTo(2 * STAGE_FRAME_BORDER, 6);
  });

  it("reserves editing space without changing the 16:9 ratio", () => {
    const plain = computeStageGeometry({ width: 1002, height: 802 });
    const editing = computeStageGeometry({ width: 1002, height: 802 }, 24);
    expect(editing.contentWidth).toBeLessThan(plain.contentWidth);
    expect(editing.contentWidth / editing.contentHeight).toBeCloseTo(16 / 9, 6);
    expect(plain.contentWidth - editing.contentWidth).toBeCloseTo(48, 6);
  });
});
