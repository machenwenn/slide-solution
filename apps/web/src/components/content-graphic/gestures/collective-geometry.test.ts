import { contentGraphic } from "@slide-solution/shared";
import { describe, expect, it } from "vitest";
import {
  gestureItemsInSelection,
  mergeMarqueeSelection,
  moveItemsByLogicalDeltaForSelection,
  normalizeSelectionRect,
  rotatedRectBounds,
  selectionIntersectionArea,
  type GestureItem,
} from "./index";

function item(id: string, overrides: Partial<GestureItem> = {}): GestureItem {
  return {
    id,
    rect: { x: 100, y: 100, width: 200, height: 100 },
    zone: contentGraphic.GRAPHIC_TECHNICAL_ZONE,
    coordinateLimit: contentGraphic.GRAPHIC_COORDINATE_LIMIT,
    minWidth: 50,
    minHeight: 40,
    groupId: null,
    operations: { move: true, resize: true, ratioLockable: true },
    ...overrides,
  };
}

describe("collective selection geometry", () => {
  it("requires positive area and rejects edge contact and empty rotated bounds corners", () => {
    const plain = item("plain");
    expect(selectionIntersectionArea({ x: 0, y: 100, width: 100, height: 100 }, plain)).toBe(0);
    expect(selectionIntersectionArea({ x: 0, y: 0, width: 200, height: 200 }, plain)).toBeGreaterThan(0);
    const rotated = item("rotated", {
      rect: { x: 800, y: 200, width: 400, height: 200 },
      rotation: 45,
    });
    const bounds = rotatedRectBounds(rotated.rect, 45);
    const corner = { x: bounds.x + 5, y: bounds.y + 5, width: 40, height: 40 };
    expect(selectionIntersectionArea(corner, rotated)).toBe(0);
    expect(gestureItemsInSelection([rotated], corner)).toEqual([]);
    expect(gestureItemsInSelection([rotated], { x: 900, y: 80, width: 50, height: 50 })).toEqual(["rotated"]);
  });

  it("normalizes reverse marquees and keeps Shift unions stable across frames", () => {
    expect(normalizeSelectionRect({ x: 300, y: 250 }, { x: 100, y: 50 })).toEqual({
      x: 100,
      y: 50,
      width: 200,
      height: 200,
    });
    const first = mergeMarqueeSelection(["first"], "first", ["second"], true);
    const second = mergeMarqueeSelection(["first"], "first", ["third"], true);
    expect(first).toEqual({ ids: ["first", "second"], primaryId: "second" });
    expect(second).toEqual({ ids: ["first", "third"], primaryId: "third" });
    expect(mergeMarqueeSelection(["first"], "first", [], true)).toEqual({
      ids: ["first"],
      primaryId: "first",
    });
  });

  it("uses one bounded delta, preserves relative geometry and deduplicates linked members", () => {
    const items = [
      item("visible", { rect: { x: 100, y: 100, width: 200, height: 100 } }),
      item("limit", {
        rect: { x: contentGraphic.GRAPHIC_COORDINATE_LIMIT, y: 400, width: 200, height: 100 },
      }),
      item("quote", { groupId: "quote-group" }),
      item("attribution", { groupId: "quote-group", rect: { x: 100, y: 300, width: 200, height: 100 } }),
    ];
    const right = moveItemsByLogicalDeltaForSelection(items, ["visible", "limit"], { x: 20, y: 10 });
    expect(right.visible?.x).toBe(100);
    expect(right.limit?.x).toBe(contentGraphic.GRAPHIC_COORDINATE_LIMIT);
    expect(right.visible?.y).toBe(110);
    expect(right.limit?.y).toBe(410);
    const grouped = moveItemsByLogicalDeltaForSelection(items, ["quote"], { x: 10, y: 20 });
    expect(grouped.quote?.x).toBe(110);
    expect(grouped.attribution?.x).toBe(110);
    expect(grouped.visible).toEqual(items[0]?.rect);
    const left = moveItemsByLogicalDeltaForSelection(items, ["visible", "limit"], { x: -20, y: -10 });
    expect((left.limit?.x ?? 0) - (left.visible?.x ?? 0)).toBe(
      (items[1]?.rect.x ?? 0) - (items[0]?.rect.x ?? 0),
    );
  });
});
