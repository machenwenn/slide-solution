import { contentGraphic } from "@slide-solution/shared";
import { describe, expect, it } from "vitest";
import {
  clientDeltaToLogical,
  clientToLogicalPoint,
  createGestureRotation,
  gestureHandleCenter,
  gestureHandleCursor,
  logicalPointToClient,
  logicalRectToClient,
  moveGesture,
  moveItemsByLogicalDelta,
  resizeGesture,
  resizeItemAtLogicalPoint,
  resizeItemByLogicalDelta,
  sampleGestureRotation,
  type GestureItem,
  type GestureViewport,
} from "./index";

const viewport: GestureViewport = {
  logicalSize: { width: 1600, height: 900 },
  content: { x: 0, y: 0, width: 800, height: 450 },
};

function item(id: string, overrides: Partial<GestureItem> = {}): GestureItem {
  return {
    id,
    rect: { x: 100, y: 100, width: 200, height: 100 },
    zone: contentGraphic.GRAPHIC_TECHNICAL_ZONE,
    minWidth: 50,
    minHeight: 40,
    groupId: null,
    operations: { move: true, resize: true, ratioLockable: true },
    ...overrides,
  };
}

describe("gesture coordinate conversion", () => {
  it("uses the real displayed scale and content origin", () => {
    expect(clientDeltaToLogical(viewport, { x: 30, y: 15 })).toEqual({ x: 60, y: 30 });
    const offset = { ...viewport, content: { x: 100, y: 50, width: 800, height: 450 } };
    expect(clientToLogicalPoint(offset, { x: 100, y: 50 })).toEqual({ x: 0, y: 0 });
    expect(clientDeltaToLogical(offset, { x: 30, y: 15 })).toEqual({ x: 60, y: 30 });
  });

  it("uses independent horizontal and vertical scales for real rectangle rounding", () => {
    const rounded = { ...viewport, content: { x: 10, y: 20, width: 800, height: 400 } };
    expect(clientToLogicalPoint(rounded, { x: 410, y: 220 })).toEqual({ x: 800, y: 450 });
    expect(clientDeltaToLogical(rounded, { x: 80, y: 40 })).toEqual({ x: 160, y: 90 });
  });

  it("maps logical rectangles back to the displayed content", () => {
    const offset = { ...viewport, content: { x: 100, y: 50, width: 800, height: 450 } };
    expect(logicalRectToClient(offset, { x: 60, y: 30, width: 200, height: 100 })).toEqual({
      x: 130,
      y: 65,
      width: 100,
      height: 50,
    });
  });
});

describe("move transformations", () => {
  it("calculates every preview from the gesture start without mutation", () => {
    const items = [item("a")];
    const before = structuredClone(items);
    expect(moveGesture(items, "a", { x: 10, y: 10 }, { x: 40, y: 25 }, viewport).a).toEqual({
      x: 160,
      y: 130,
      width: 200,
      height: 100,
    });
    expect(moveGesture(items, "a", { x: 10, y: 10 }, { x: 50, y: 35 }, viewport).a).toEqual({
      x: 180,
      y: 150,
      width: 200,
      height: 100,
    });
    expect(items).toEqual(before);
  });

  it("moves a group by the same delta beyond the plan and column boundaries", () => {
    const items = [
      item("quote", {
        rect: { x: 100, y: 100, width: 500, height: 100 },
        groupId: "quote-group",
      }),
      item("attribution", {
        rect: { x: 100, y: 250, width: 200, height: 50 },
        groupId: "quote-group",
      }),
    ];
    const result = moveItemsByLogicalDelta(items, "quote", { x: 500, y: -200 });
    expect(result.quote).toMatchObject({ x: 600, y: -100 });
    expect(result.attribution).toMatchObject({ x: 600, y: 50 });
  });

  it("keeps the required off-plan visible intersection", () => {
    const rect = item("a", { rect: { x: -120, y: -60, width: 400, height: 300 } }).rect;
    const visibleWidth = Math.min(1600, rect.x + rect.width) - Math.max(0, rect.x);
    const visibleHeight = Math.min(900, rect.y + rect.height) - Math.max(0, rect.y);
    expect({ visibleWidth, visibleHeight }).toEqual({ visibleWidth: 280, visibleHeight: 240 });
    expect(moveItemsByLogicalDelta([item("a", { rect })], "a", { x: -500, y: -400 }).a).toMatchObject({
      x: -620,
      y: -460,
    });
  });

  it("does not move disabled items", () => {
    const items = [item("a", { operations: { move: false, resize: true, ratioLockable: false } })];
    expect(moveItemsByLogicalDelta(items, "a", { x: 20, y: 20 }).a).toEqual(items[0]?.rect);
  });
});

describe("resize transformations", () => {
  it("keeps the opposite corner fixed and enforces minimum dimensions", () => {
    const original = item("a");
    const result = resizeItemAtLogicalPoint(original, "se", { x: 120, y: 110 });
    expect(result).toEqual({ x: 100, y: 100, width: 50, height: 40 });
    const northwest = resizeItemAtLogicalPoint(original, "nw", { x: 500, y: 500 });
    expect(northwest).toMatchObject({ width: 50, height: 40 });
    expect(northwest.x + northwest.width).toBe(300);
    expect(northwest.y + northwest.height).toBe(200);
  });

  it("supports free and locked frame ratios within the zone", () => {
    const original = item("a", { zone: { x: 0, y: 0, width: 500, height: 500 } });
    const free = resizeItemAtLogicalPoint(original, "se", { x: 400, y: 180 });
    expect(free).toMatchObject({ width: 300, height: 80 });
    const locked = resizeItemAtLogicalPoint(original, "se", { x: 400, y: 180 }, true);
    expect(locked.width / locked.height).toBeCloseTo(2);
    expect(locked.x).toBe(100);
    expect(locked.y).toBe(100);
  });

  it("uses only pointer movement from the gesture start", () => {
    const items = [item("a")];
    const result = resizeGesture(
      items,
      "a",
      "se",
      { x: 100, y: 100 },
      { x: 200, y: 150 },
      viewport,
    );
    expect(result.a).toEqual({ x: 100, y: 100, width: 400, height: 200 });
  });

  it("resizes from all eight handles with fixed opposite edges", () => {
    const original = item("a", { rect: { x: 200, y: 150, width: 400, height: 240 } });
    const cases = [
      ["nw", { x: 240, y: 130, width: 360, height: 260 }],
      ["n", { x: 200, y: 130, width: 400, height: 260 }],
      ["ne", { x: 200, y: 130, width: 440, height: 260 }],
      ["e", { x: 200, y: 150, width: 440, height: 240 }],
      ["se", { x: 200, y: 150, width: 440, height: 220 }],
      ["s", { x: 200, y: 150, width: 400, height: 220 }],
      ["sw", { x: 240, y: 150, width: 360, height: 220 }],
      ["w", { x: 240, y: 150, width: 360, height: 240 }],
    ] as const;
    for (const [handle, expected] of cases) {
      expect(resizeItemByLogicalDelta(original, handle, { x: 40, y: -20 })).toEqual(expected);
    }
  });

  it("centers edge handles on their exact segments", () => {
    const rect = { x: 100, y: 50, width: 400, height: 200 };
    expect(gestureHandleCenter(rect, "n")).toEqual({ x: 300, y: 50 });
    expect(gestureHandleCenter(rect, "e")).toEqual({ x: 500, y: 150 });
    expect(gestureHandleCenter(rect, "s")).toEqual({ x: 300, y: 250 });
    expect(gestureHandleCenter(rect, "w")).toEqual({ x: 100, y: 150 });
  });

  it("enforces explicit dimension maximums", () => {
    const original = item("a", { maxWidth: 500, maxHeight: 300 });
    expect(resizeItemByLogicalDelta(original, "se", { x: 1000, y: 1000 })).toEqual({
      x: 100,
      y: 100,
      width: 500,
      height: 300,
    });
  });

  it("ignores an off-center handle grab when applying pointer movement", () => {
    const items = [item("a", { rect: { x: 200, y: 150, width: 400, height: 240 } })];
    const result = resizeGesture(
      items,
      "a",
      "e",
      { x: 314, y: 240 },
      { x: 320, y: 240 },
      viewport,
    );
    expect(result.a).toEqual({ x: 200, y: 150, width: 412, height: 240 });
  });

  it("projects the right handle at 90 degrees and preserves the west midpoint", () => {
    const original = item("a", { rotation: 90 });
    const result = resizeItemByLogicalDelta(original, "e", { x: 0, y: 40 });
    expect(result.x).toBeCloseTo(80, 9);
    expect(result.y).toBeCloseTo(120, 9);
    expect(result.width).toBeCloseTo(240, 9);
    expect(result.height).toBeCloseTo(100, 9);
    const west = contentGraphic.rotateGraphicPoint(
      gestureHandleCenter(result, "w"),
      contentGraphic.graphicRectCenter(result),
      90,
    );
    expect(west.x).toBeCloseTo(200, 9);
    expect(west.y).toBeCloseTo(50, 9);
  });

  it("preserves every opposite anchor across rotations and handle directions", () => {
    const opposites = {
      nw: "se", n: "s", ne: "sw", e: "w", se: "nw", s: "n", sw: "ne", w: "e",
    } as const;
    for (const rotation of [0, 1, 45, 89.9, 90, 135, 180, 270, 359]) {
      for (const handle of Object.keys(opposites) as (keyof typeof opposites)[]) {
        const original = item("a", { rotation });
        const opposite = opposites[handle];
        const before = contentGraphic.rotateGraphicPoint(
          gestureHandleCenter(original.rect, opposite),
          contentGraphic.graphicRectCenter(original.rect),
          rotation,
        );
        const rect = resizeItemByLogicalDelta(original, handle, { x: 35, y: -25 });
        const after = contentGraphic.rotateGraphicPoint(
          gestureHandleCenter(rect, opposite),
          contentGraphic.graphicRectCenter(rect),
          rotation,
        );
        expect(after.x).toBeCloseTo(before.x, 6);
        expect(after.y).toBeCloseTo(before.y, 6);
      }
    }
  });

  it("keeps minimum-size anchors and reduces delta at technical boundaries", () => {
    const minimum = item("a", { rotation: 45 });
    const minimized = resizeItemByLogicalDelta(minimum, "se", { x: 0, y: -2000 });
    expect(minimized.width).toBe(minimum.minWidth);
    expect(minimized.height).toBe(minimum.minHeight);
    const before = contentGraphic.rotateGraphicPoint(
      gestureHandleCenter(minimum.rect, "nw"),
      contentGraphic.graphicRectCenter(minimum.rect),
      45,
    );
    const after = contentGraphic.rotateGraphicPoint(
      gestureHandleCenter(minimized, "nw"),
      contentGraphic.graphicRectCenter(minimized),
      45,
    );
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);

    const limit = contentGraphic.GRAPHIC_COORDINATE_LIMIT;
    const bounded = item("a", {
      rect: { x: limit - 200, y: 100, width: 200, height: 100 },
      rotation: 45,
      coordinateLimit: limit,
      maxWidth: contentGraphic.GRAPHIC_DIMENSION_LIMIT,
      maxHeight: contentGraphic.GRAPHIC_DIMENSION_LIMIT,
    });
    const result = resizeItemByLogicalDelta(bounded, "se", { x: 1000, y: 1000 });
    expect(Math.abs(result.x)).toBeLessThanOrEqual(limit);
    expect(Math.abs(result.y)).toBeLessThanOrEqual(limit);
    expect(result.width).toBeLessThanOrEqual(contentGraphic.GRAPHIC_DIMENSION_LIMIT);
    expect(result.height).toBeLessThanOrEqual(contentGraphic.GRAPHIC_DIMENSION_LIMIT);
    const boundedBefore = contentGraphic.rotateGraphicPoint(
      gestureHandleCenter(bounded.rect, "nw"),
      contentGraphic.graphicRectCenter(bounded.rect),
      45,
    );
    const boundedAfter = contentGraphic.rotateGraphicPoint(
      gestureHandleCenter(result, "nw"),
      contentGraphic.graphicRectCenter(result),
      45,
    );
    expect(boundedAfter.x).toBeCloseTo(boundedBefore.x, 6);
    expect(boundedAfter.y).toBeCloseTo(boundedBefore.y, 6);
  });

  it("preserves ratio and the opposite anchor for rotated corner resizing", () => {
    const original = item("a", { rotation: 45 });
    const result = resizeItemByLogicalDelta(original, "se", { x: 60, y: 20 }, true);
    expect(result.width / result.height).toBeCloseTo(2, 9);
    const before = contentGraphic.rotateGraphicPoint(
      gestureHandleCenter(original.rect, "nw"),
      contentGraphic.graphicRectCenter(original.rect),
      45,
    );
    const after = contentGraphic.rotateGraphicPoint(
      gestureHandleCenter(result, "nw"),
      contentGraphic.graphicRectCenter(result),
      45,
    );
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
  });

  it("orients resize cursors into the nearest CSS family", () => {
    expect(gestureHandleCursor("e", 0)).toBe("ew-resize");
    expect(gestureHandleCursor("e", 90)).toBe("ns-resize");
    expect(gestureHandleCursor("n", 90)).toBe("ew-resize");
    expect(gestureHandleCursor("se", 45)).toBe("ns-resize");
    expect(gestureHandleCursor("ne", 45)).toBe("ew-resize");
  });
});

describe("rotation gestures", () => {
  const clientAtAngle = (item: GestureItem, angle: number) => {
    const center = contentGraphic.graphicRectCenter(item.rect);
    const radians = angle * Math.PI / 180;
    return logicalPointToClient(viewport, {
      x: center.x + Math.cos(radians) * 100,
      y: center.y + Math.sin(radians) * 100,
    });
  };

  it("continues across ±180 and normalizes 359 toward 1", () => {
    const original = item("a", { rotation: 10 });
    const state = createGestureRotation(original, clientAtAngle(original, 179), viewport);
    const crossed = sampleGestureRotation(original, clientAtAngle(original, -179), viewport, state, false);
    expect(crossed.rotation).toBeCloseTo(12, 9);
    const returned = sampleGestureRotation(original, clientAtAngle(original, 179), viewport, crossed.state, false);
    expect(returned.rotation).toBeCloseTo(10, 9);

    const wrapped = item("a", { rotation: 359 });
    const wrappedStart = createGestureRotation(wrapped, clientAtAngle(wrapped, 0), viewport);
    expect(sampleGestureRotation(wrapped, clientAtAngle(wrapped, 2), viewport, wrappedStart, false).rotation)
      .toBeCloseTo(1, 9);
  });

  it("rounds with Shift and restores the free origin angle when Shift is released", () => {
    const original = item("a", { rotation: 7 });
    const start = createGestureRotation(original, clientAtAngle(original, 0), viewport);
    const current = clientAtAngle(original, 16);
    const shifted = sampleGestureRotation(original, current, viewport, start, true);
    expect(shifted.rotation).toBe(30);
    const released = sampleGestureRotation(original, current, viewport, shifted.state, false);
    expect(released.rotation).toBeCloseTo(23, 9);
    const center = logicalPointToClient(viewport, contentGraphic.graphicRectCenter(original.rect));
    const ignored = sampleGestureRotation(original, center, viewport, released.state, false);
    expect(ignored.state).toBe(released.state);
    expect(ignored.rotation).toBe(released.rotation);
  });

  it("returns to the initial angle after 100 inverse rotations without drift", () => {
    const original = item("a", { rotation: 12 });
    let state = createGestureRotation(original, clientAtAngle(original, 0), viewport);
    for (let cycle = 0; cycle < 100; cycle += 1) {
      for (let angle = 1; angle <= 360; angle += 1) {
        state = sampleGestureRotation(original, clientAtAngle(original, angle), viewport, state, false).state;
      }
      for (let angle = 359; angle >= 0; angle -= 1) {
        state = sampleGestureRotation(original, clientAtAngle(original, angle), viewport, state, false).state;
      }
    }
    expect(state.rotation).toBeCloseTo(12, 6);
  });
});
