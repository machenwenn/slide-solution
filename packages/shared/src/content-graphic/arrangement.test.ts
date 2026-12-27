import { describe, expect, it } from "vitest";
import {
  alignGraphicItems,
  distributeGraphicItems,
  type GraphicAlignmentCommand,
  type GraphicArrangementItem,
  type GraphicArrangementResult,
  type GraphicDistributionAxis,
} from "./arrangement";
import { GRAPHIC_COORDINATE_LIMIT, type GraphicRect } from "./schema";
import { graphicRotatedBounds } from "./rotation";

function item(
  id: string,
  rect: GraphicRect,
  rotation = 0,
  depth = 0,
): GraphicArrangementItem {
  return { id, rect, rotation, depth };
}

function rectangle(result: GraphicArrangementResult, id: string, fallback: GraphicRect): GraphicRect {
  if (!result.ok) throw new Error(result.error);
  return result.rectangles[id] ?? fallback;
}

function positioned(result: GraphicArrangementResult, items: readonly GraphicArrangementItem[], axis: GraphicDistributionAxis) {
  return Object.fromEntries(items.map((entry) => {
    const rect = rectangle(result, entry.id, entry.rect);
    const bounds = graphicRotatedBounds(rect, entry.rotation ?? 0);
    return [entry.id, axis === "x" ? bounds.x : bounds.y];
  }));
}

describe("graphic alignment", () => {
  it("aligns all six commands on oriented bounds at 0, 45, and 90 degrees", () => {
    const commands: readonly { readonly command: GraphicAlignmentCommand; readonly expected: number }[] = [
      { command: "left", expected: 0 },
      { command: "center-x", expected: 800 },
      { command: "right", expected: 1600 },
      { command: "top", expected: 0 },
      { command: "center-y", expected: 450 },
      { command: "bottom", expected: 900 },
    ];
    for (const rotation of [0, 45, 90]) {
      for (const { command, expected } of commands) {
        const original = item("a", { x: 100, y: 100, width: 200, height: 100 }, rotation);
        const before = structuredClone(original);
        const result = alignGraphicItems([original], ["a"], command, "slide");
        const rect = rectangle(result, "a", original.rect);
        const bounds = graphicRotatedBounds(rect, rotation);
        const horizontal = command === "left" || command === "center-x" || command === "right";
        const actual = command === "left" ? bounds.x
          : command === "center-x" ? bounds.x + bounds.width / 2
            : command === "right" ? bounds.x + bounds.width
              : command === "top" ? bounds.y
                : command === "center-y" ? bounds.y + bounds.height / 2
                  : bounds.y + bounds.height;
        expect(actual).toBeCloseTo(expected, 6);
        expect(rect.width).toBe(original.rect.width);
        expect(rect.height).toBe(original.rect.height);
        if (horizontal) expect(rect.y).toBe(original.rect.y);
        else expect(rect.x).toBe(original.rect.x);
        expect(original).toEqual(before);
      }
    }
  });

  it("uses one frozen collective reference for every selected object", () => {
    const items = [
      item("a", { x: 100, y: 100, width: 200, height: 100 }, 45, 0),
      item("b", { x: 500, y: 300, width: 160, height: 240 }, 90, 1),
    ];
    const initialBounds = items.map((entry) => graphicRotatedBounds(entry.rect, entry.rotation));
    const expectedLeft = Math.min(...initialBounds.map((bounds) => bounds.x));
    const result = alignGraphicItems(items, ["a", "b"], "left", "selection");
    for (const entry of items) {
      const rect = rectangle(result, entry.id, entry.rect);
      expect(graphicRotatedBounds(rect, entry.rotation).x).toBeCloseTo(expectedLeft, 6);
      expect(rect.width).toBe(entry.rect.width);
      expect(rect.height).toBe(entry.rect.height);
    }
  });

  it("allows off-plan sources but refuses the whole command at technical bounds", () => {
    const offPlan = item("off", { x: -100, y: -50, width: 200, height: 100 });
    const allowed = alignGraphicItems([offPlan], ["off"], "left", "slide");
    expect(graphicRotatedBounds(rectangle(allowed, "off", offPlan.rect), 0).x).toBe(0);

    const items = [
      item("high", { x: GRAPHIC_COORDINATE_LIMIT - 100, y: 0, width: 1000, height: 100 }, 0, 0),
      item("low", { x: -GRAPHIC_COORDINATE_LIMIT, y: 0, width: 200, height: 100 }, 0, 1),
    ];
    const refused = alignGraphicItems(items, ["high", "low"], "right", "selection");
    expect(refused).toEqual({ ok: false, error: "technical-bounds" });
  });
});

describe("graphic distribution", () => {
  it("matches the horizontal selection and slide examples", () => {
    const items = [
      item("a", { x: 100, y: 0, width: 100, height: 50 }, 0, 0),
      item("b", { x: 500, y: 0, width: 200, height: 50 }, 0, 1),
      item("c", { x: 800, y: 0, width: 300, height: 50 }, 0, 2),
    ];
    const selection = distributeGraphicItems(items, ["c", "a", "b"], "x", "selection");
    expect(positioned(selection, items, "x")).toEqual({ a: 100, b: 400, c: 800 });
    const slide = distributeGraphicItems(items, ["c", "a", "b"], "x", "slide");
    expect(positioned(slide, items, "x")).toEqual({ a: 0, b: 600, c: 1300 });
  });

  it("matches the vertical calculation and avoids rewriting an existing distribution", () => {
    const items = [
      item("a", { x: 0, y: 100, width: 50, height: 100 }, 0, 0),
      item("b", { x: 0, y: 500, width: 50, height: 200 }, 0, 1),
      item("c", { x: 0, y: 800, width: 50, height: 300 }, 0, 2),
    ];
    const selection = distributeGraphicItems(items, ["a", "b", "c"], "y", "selection");
    expect(positioned(selection, items, "y")).toEqual({ a: 100, b: 400, c: 800 });
    const slide = distributeGraphicItems(items, ["a", "b", "c"], "y", "slide");
    expect(positioned(slide, items, "y")).toEqual({ a: 0, b: 250, c: 600 });

    const distributed = items.map((entry) => ({
      ...entry,
      rect: rectangle(selection, entry.id, entry.rect),
    }));
    const repeated = distributeGraphicItems(distributed, ["a", "b", "c"], "y", "selection");
    expect(repeated).toEqual({ ok: true, rectangles: {} });
  });

  it("uses depth as the stable tie-breaker", () => {
    const items = [
      item("a", { x: 0, y: 0, width: 100, height: 50 }, 0, 2),
      item("b", { x: 0, y: 0, width: 100, height: 50 }, 0, 1),
      item("c", { x: 500, y: 0, width: 100, height: 50 }, 0, 0),
    ];
    const result = distributeGraphicItems(items, ["a", "b", "c"], "x", "selection");
    expect(positioned(result, items, "x")).toEqual({ a: 250, b: 0, c: 500 });
  });

  it("rejects insufficient objects, negative space, and nested extremes", () => {
    const pair = [
      item("a", { x: 0, y: 0, width: 100, height: 100 }),
      item("b", { x: 200, y: 0, width: 100, height: 100 }),
    ];
    expect(distributeGraphicItems(pair, ["a", "b"], "x", "slide")).toEqual({
      ok: false,
      error: "minimum-selection",
    });
    const wide = [0, 1, 2].map((index) => item(
      `wide-${index}`,
      { x: index * 800, y: 0, width: 800, height: 100 },
      0,
      index,
    ));
    expect(distributeGraphicItems(wide, wide.map((entry) => entry.id), "x", "slide")).toEqual({
      ok: false,
      error: "negative-space",
    });
    const nested = [
      item("outer", { x: 0, y: 0, width: 500, height: 100 }, 0, 0),
      item("middle", { x: 200, y: 0, width: 50, height: 100 }, 0, 1),
      item("inner", { x: 100, y: 0, width: 100, height: 100 }, 0, 2),
    ];
    expect(distributeGraphicItems(nested, ["outer", "middle", "inner"], "x", "selection")).toEqual({
      ok: false,
      error: "nested-extremes",
    });
  });
});
