import { contentGraphic } from "@slide-solution/shared";
import { describe, expect, it } from "vitest";
import { logicalPointToClient } from "./transformations";
import { sampleGestureMagnetism, type GestureGuide } from "./magnetism";
import type { GestureItem, GesturePoint, GestureViewport } from "./types";

function viewport(scale = 0.5): GestureViewport {
  return {
    logicalSize: { width: 1600, height: 900 },
    content: { x: 0, y: 0, width: 1600 * scale, height: 900 * scale },
  };
}

function item(id: string, rect: GestureItem["rect"], overrides: Partial<GestureItem> = {}): GestureItem {
  return {
    id,
    rect,
    zone: contentGraphic.GRAPHIC_TECHNICAL_ZONE,
    minWidth: 40,
    minHeight: 40,
    groupId: null,
    operations: { move: true, resize: true, ratioLockable: true },
    ...overrides,
  };
}

function point(viewport: GestureViewport, x: number, y: number): GesturePoint {
  return logicalPointToClient(viewport, { x, y });
}

function centerX(rect: GestureItem["rect"]): number {
  return rect.x + rect.width / 2;
}

function centerY(rect: GestureItem["rect"]): number {
  return rect.y + rect.height / 2;
}

describe("graphic movement magnetism", () => {
  it("uses CSS distances at three scales", () => {
    for (const scale of [0.25, 0.5, 1]) {
      const view = viewport(scale);
      const original = item("a", { x: 100, y: 100, width: 200, height: 100 });
      const rawCenter = 800 + 4 / scale;
      const sample = sampleGestureMagnetism(
        [original],
        ["a"],
        point(view, 200, 150),
        point(view, rawCenter, 150),
        view,
        true,
      );
      const rect = sample.rectangles.a as GestureItem["rect"];
      expect(centerX(rect)).toBeCloseTo(800, 6);
      expect(sample.guides).toHaveLength(1);
      expect(sample.guides[0]).toMatchObject({ axis: "x", position: 800, distance: 4 });
    }
  });

  it("holds through 8 px and releases without oscillation over 30 round trips", () => {
    const view = viewport(0.5);
    const original = item("a", { x: 100, y: 100, width: 200, height: 100 });
    let previous: readonly GestureGuide[] = [];
    for (let cycle = 0; cycle < 30; cycle += 1) {
      for (const distance of [4, 6, 7.9, 8.1]) {
        const rawCenter = 800 + distance / 0.5;
        const sample = sampleGestureMagnetism(
          [original],
          ["a"],
          point(view, 200, 150),
          point(view, rawCenter, 150),
          view,
          true,
          previous,
        );
        const rect = sample.rectangles.a as GestureItem["rect"];
        if (distance < 8) {
          expect(sample.guides).toHaveLength(1);
          expect(centerX(rect)).toBeCloseTo(800, 6);
        } else {
          expect(sample.guides).toEqual([]);
          expect(centerX(rect)).toBeCloseTo(rawCenter, 6);
        }
        previous = sample.guides;
      }
    }
  });

  it("suspends snapping when disabled and keeps axes independent", () => {
    const view = viewport(1);
    const original = item("a", { x: 100, y: 100, width: 200, height: 100 });
    const start = point(view, 200, 150);
    const current = point(view, 805, 455);
    const snapped = sampleGestureMagnetism([original], ["a"], start, current, view, true);
    expect(snapped.guides.map((guide) => guide.axis).sort()).toEqual(["x", "y"]);
    expect(centerX(snapped.rectangles.a as GestureItem["rect"])).toBeCloseTo(800, 6);
    expect(centerY(snapped.rectangles.a as GestureItem["rect"])).toBeCloseTo(450, 6);
    const suspended = sampleGestureMagnetism([original], ["a"], start, current, view, false, snapped.guides);
    expect(suspended.guides).toEqual([]);
    expect(centerX(suspended.rectangles.a as GestureItem["rect"])).toBeCloseTo(805, 6);
    expect(centerY(suspended.rectangles.a as GestureItem["rect"])).toBeCloseTo(455, 6);
  });

  it("prioritizes the plan center and then stable object order", () => {
    const view = viewport(1);
    const moving = item("a", { x: 100, y: 100, width: 200, height: 100 });
    const other = item("b", { x: 700, y: 100, width: 200, height: 100 });
    const planFirst = sampleGestureMagnetism(
      [moving, other],
      ["a"],
      point(view, 200, 150),
      point(view, 805, 150),
      view,
      true,
    );
    expect(planFirst.guides.find((guide) => guide.axis === "x")?.targetId).toBe("plan:x:center");

    const first = item("b", { x: 710, y: 100, width: 200, height: 100 });
    const second = item("c", { x: 710, y: 300, width: 200, height: 100 });
    const stable = sampleGestureMagnetism(
      [moving, first, second],
      ["a"],
      point(view, 200, 150),
      point(view, 806, 150),
      view,
      true,
    );
    expect(stable.guides.find((guide) => guide.axis === "x")?.targetId).toMatch(/^object:b:/);
  });

  it("snaps the collective envelope while preserving distinct rotations and relative geometry", () => {
    const view = viewport(0.5);
    const items = [
      item("a", { x: 100, y: 100, width: 200, height: 100 }, { rotation: 45 }),
      item("b", { x: 500, y: 300, width: 160, height: 240 }, { rotation: 90 }),
    ];
    const bounds = items.map((entry) => contentGraphic.graphicRotatedBounds(entry.rect, entry.rotation));
    const left = Math.min(...bounds.map((rect) => rect.x));
    const right = Math.max(...bounds.map((rect) => rect.x + rect.width));
    const top = Math.min(...bounds.map((rect) => rect.y));
    const bottom = Math.max(...bounds.map((rect) => rect.y + rect.height));
    const initialCenter = { x: (left + right) / 2, y: (top + bottom) / 2 };
    const rawCenter = 800 + 4 / 0.5;
    const sample = sampleGestureMagnetism(
      items,
      ["a", "b"],
      point(view, initialCenter.x, initialCenter.y),
      point(view, rawCenter, initialCenter.y),
      view,
      true,
    );
    expect(sample.guides.find((guide) => guide.axis === "x")).toMatchObject({
      movingId: "collection:x:center",
      position: 800,
    });
    const deltas = items.map((entry) => {
      const rect = sample.rectangles[entry.id] as GestureItem["rect"];
      return { x: rect.x - entry.rect.x, y: rect.y - entry.rect.y };
    });
    expect(deltas[1]).toEqual(deltas[0]);
    const finalBounds = items.map((entry) => contentGraphic.graphicRotatedBounds(
      sample.rectangles[entry.id] as GestureItem["rect"],
      entry.rotation,
    ));
    const finalLeft = Math.min(...finalBounds.map((rect) => rect.x));
    const finalRight = Math.max(...finalBounds.map((rect) => rect.x + rect.width));
    expect((finalLeft + finalRight) / 2).toBeCloseTo(800, 6);
  });

  it("ignores entirely off-plan targets but retains partially visible targets", () => {
    const view = viewport(1);
    const moving = item("a", { x: -400, y: 100, width: 100, height: 100 });
    const outside = item("b", { x: -390, y: 100, width: 100, height: 100 });
    const ignored = sampleGestureMagnetism(
      [moving, outside],
      ["a"],
      point(view, -350, 150),
      point(view, -345, 150),
      view,
      true,
    );
    expect(ignored.guides).toEqual([]);
    expect(centerX(ignored.rectangles.a as GestureItem["rect"])).toBeCloseTo(-345, 6);

    const partialMoving = item("a", { x: -100, y: 100, width: 100, height: 100 });
    const partial = item("c", { x: -75, y: 100, width: 100, height: 100 });
    const included = sampleGestureMagnetism(
      [partialMoving, partial],
      ["a"],
      point(view, -50, 150),
      point(view, -30, 150),
      view,
      true,
    );
    expect(included.guides.find((guide) => guide.axis === "x")?.targetId).toMatch(/^object:c:/);
    expect(centerX(included.rectangles.a as GestureItem["rect"])).toBeCloseTo(-25, 6);
  });

  it("does not display a guide when technical bounds prevent the correction", () => {
    const view = viewport(1);
    const moving = item("a", { x: 995, y: 100, width: 100, height: 100 }, { coordinateLimit: 1000 });
    const target = item("b", { x: 1005, y: 100, width: 100, height: 100 });
    const sample = sampleGestureMagnetism(
      [moving, target],
      ["a"],
      point(view, 1045, 150),
      point(view, 1055, 150),
      view,
      true,
    );
    expect(sample.guides.find((guide) => guide.axis === "x")).toBeUndefined();
    expect(sample.rectangles.a?.x).toBe(1000);
  });
});
