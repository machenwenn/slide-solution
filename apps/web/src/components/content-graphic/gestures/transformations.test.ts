import { contentGraphic } from "@slide-solution/shared";
import { describe, expect, it } from "vitest";
import {
  clientDeltaToLogical,
  clientToLogicalPoint,
  gestureHandleCenter,
  logicalRectToClient,
  moveGesture,
  moveItemsByLogicalDelta,
  resizeGesture,
  resizeItemAtLogicalPoint,
  resizeItemByLogicalDelta,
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
});
