import { describe, expect, it } from "vitest";
import {
  clientDeltaToLogical,
  clientToLogicalPoint,
  logicalRectToClient,
  moveGesture,
  moveItemsByLogicalDelta,
  resizeGesture,
  resizeItemAtLogicalPoint,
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
    zone: { x: 0, y: 0, width: 1600, height: 900 },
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

  it("rejects non-uniform scaling", () => {
    expect(() =>
      clientToLogicalPoint(
        { ...viewport, content: { x: 0, y: 0, width: 800, height: 400 } },
        { x: 0, y: 0 },
      ),
    ).toThrow(RangeError);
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

  it("bounds a group by its most constrained member", () => {
    const items = [
      item("quote", {
        rect: { x: 100, y: 100, width: 500, height: 100 },
        groupId: "quote-group",
      }),
      item("attribution", {
        rect: { x: 100, y: 250, width: 200, height: 50 },
        zone: { x: 0, y: 0, width: 400, height: 900 },
        groupId: "quote-group",
      }),
    ];
    const result = moveItemsByLogicalDelta(items, "quote", { x: 500, y: 20 });
    expect(result.quote).toMatchObject({ x: 200, y: 120 });
    expect(result.attribution).toMatchObject({ x: 200, y: 270 });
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

  it("uses absolute pointer coordinates from the current gesture", () => {
    const items = [item("a")];
    const result = resizeGesture(
      items,
      "a",
      "se",
      { x: 999, y: 999 },
      { x: 200, y: 150 },
      viewport,
    );
    expect(result.a).toEqual({ x: 100, y: 100, width: 300, height: 200 });
  });
});
