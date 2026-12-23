import { describe, expect, it } from "vitest";
import { createGraphicGestureFixture } from "./fixtures";
import { moveItemsByLogicalDelta, rectanglesEqual, rectanglesFromItems } from "./transformations";

describe("graphic gesture fixture", () => {
  it("returns fresh grouped items and compares rectangles by id", () => {
    const first = createGraphicGestureFixture();
    const second = createGraphicGestureFixture();
    expect(first.items).not.toBe(second.items);
    const before = rectanglesFromItems(first.items);
    const after = moveItemsByLogicalDelta(first.items, "quote", { x: 10, y: 10 });
    expect(rectanglesEqual(before, before)).toBe(true);
    expect(rectanglesEqual(before, after)).toBe(false);
    const quote = before.quote;
    const attribution = before.attribution;
    if (!quote || !attribution) throw new Error("Missing fixture rectangles");
    expect(after.quote?.x).toBe(quote.x + 10);
    expect(after.attribution?.x).toBe(attribution.x + 10);
  });
});
