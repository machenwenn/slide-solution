import { describe, expect, it } from "vitest";
import {
  createEmptyGraphicV2,
  createGraphicPreset,
  graphicLocalCoordinates,
  graphicPointFromLocalCoordinates,
  graphicPointInRotatedRect,
  graphicRectCenter,
  graphicRectCorners,
  graphicRotatedBounds,
  graphicRotationAxes,
  graphicSignedAngleDelta,
  insertGraphicImage,
  insertGraphicText,
  normalizeGraphicRotation,
  patchGraphicRotations,
  rotateGraphicPoint,
} from "./index";

function fixture() {
  let graphic = createEmptyGraphicV2();
  graphic = insertGraphicText(graphic, "text", { text: "Rotated text" }).graphic;
  graphic = insertGraphicImage(graphic, "image").graphic;
  return { ...graphic, readingOrder: ["image", "text"] };
}

describe("graphic rotation documents", () => {
  it("normalizes arbitrary finite angles and rejects non-finite values", () => {
    expect(normalizeGraphicRotation(-1)).toBe(359);
    expect(normalizeGraphicRotation(-360)).toBe(0);
    expect(normalizeGraphicRotation(360)).toBe(0);
    expect(normalizeGraphicRotation(725)).toBe(5);
    expect(normalizeGraphicRotation(89.9)).toBe(89.9);
    expect(() => normalizeGraphicRotation(Number.NaN)).toThrow(RangeError);
    expect(() => normalizeGraphicRotation(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it("patches only V2 rotations and returns identity for no-ops and V1", () => {
    const graphic = fixture();
    const readingOrder = graphic.readingOrder;
    const elementOrder = graphic.elementOrder;
    const next = patchGraphicRotations(graphic, { text: -90, image: 720 });
    expect(next.elements.text).toMatchObject({ rotation: 270 });
    expect(next.elements.image).toMatchObject({ rotation: 0 });
    expect(next.elements.text?.rect).toEqual(graphic.elements.text?.rect);
    expect(next.readingOrder).toBe(readingOrder);
    expect(next.elementOrder).toBe(elementOrder);
    expect(patchGraphicRotations(next, { text: 270, image: 0 })).toBe(next);
    const v1 = createGraphicPreset("title", {
      labels: { title: "Title" },
      createId: (role) => role,
    });
    expect(patchGraphicRotations(v1, { title: 45 })).toBe(v1);
  });
});

describe("oriented graphic geometry", () => {
  const rect = { x: 100, y: 100, width: 200, height: 100 };

  it("uses centered local axes and round-trips points through them", () => {
    expect(graphicRectCenter(rect)).toEqual({ x: 200, y: 150 });
    const axes = graphicRotationAxes(90);
    expect(axes.u.x).toBeCloseTo(0, 12);
    expect(axes.u.y).toBeCloseTo(1, 12);
    expect(axes.v.x).toBeCloseTo(-1, 12);
    expect(axes.v.y).toBeCloseTo(0, 12);
    const point = graphicPointFromLocalCoordinates(rect, { x: 50, y: 25 }, 45);
    const local = graphicLocalCoordinates(point, rect, 45);
    expect(local.x).toBeCloseTo(50, 12);
    expect(local.y).toBeCloseTo(25, 12);
  });

  it("matches the numerical bounds controls at 45, 90, and 360 degrees", () => {
    const quarter = graphicRotatedBounds(rect, 90);
    expect(quarter.x).toBeCloseTo(150, 12);
    expect(quarter.y).toBeCloseTo(50, 12);
    expect(quarter.width).toBeCloseTo(100, 12);
    expect(quarter.height).toBeCloseTo(200, 12);
    const diagonal = graphicRotatedBounds(rect, 45);
    expect(diagonal.width).toBeCloseTo(212.132034355964, 12);
    expect(diagonal.height).toBeCloseTo(212.132034355964, 12);
    expect(graphicRotatedBounds(rect, 360)).toEqual(rect);
    const corner = graphicRectCorners(rect, 90)[0];
    expect(corner?.x).toBeCloseTo(250, 12);
    expect(corner?.y).toBeCloseTo(50, 12);
  });

  it("hit-tests the oriented rectangle rather than its empty bounds corners", () => {
    const bounds = graphicRotatedBounds(rect, 45);
    expect(graphicPointInRotatedRect(graphicRectCenter(rect), rect, 45)).toBe(true);
    expect(graphicPointInRotatedRect({ x: bounds.x + 1, y: bounds.y + 1 }, rect, 45)).toBe(false);
    const edge = graphicPointFromLocalCoordinates(rect, { x: 100, y: 0 }, 45);
    expect(graphicPointInRotatedRect(edge, rect, 45)).toBe(true);
  });

  it("rotates points and continues angles across the signed-angle boundary", () => {
    const rotated = rotateGraphicPoint({ x: 300, y: 150 }, { x: 200, y: 150 }, 90);
    expect(rotated.x).toBeCloseTo(200, 12);
    expect(rotated.y).toBeCloseTo(250, 12);
    expect(graphicSignedAngleDelta(-179, 179)).toBe(2);
    expect(graphicSignedAngleDelta(179, -179)).toBe(-2);
    expect(graphicSignedAngleDelta(1, 359)).toBe(2);
  });
});
