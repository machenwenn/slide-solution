import { describe, expect, it } from "vitest";
import {
  canReorderGraphicElements,
  createEmptyGraphicV2,
  createGraphicPreset,
  graphicHitTestOrder,
  graphicPaintOrder,
  insertGraphicText,
  moveGraphicElementsToVisualIndex,
  moveGraphicLayerOrderToVisualIndex,
  reorderGraphicElements,
  reorderGraphicLayerOrder,
} from "./index";

const order = ["A", "B", "C", "D", "E"];

describe("graphic paint order", () => {
  it("paints images before text and hit-tests in reverse without reordering families", () => {
    const graphic = createGraphicPreset("text-image", {
      labels: {
        title: "Title",
        subtitle: "Subtitle",
        text: "Text",
        quote: "Quote",
        attribution: "Attribution",
        imageAlt: "Image",
      },
      createId: (role) => role,
    });
    graphic.elementOrder = ["title", "image", "text"];

    expect(graphicPaintOrder(graphic)).toEqual(["image", "title", "text"]);
    expect(graphicHitTestOrder(graphic)).toEqual(["text", "title", "image"]);
  });

  it("partitions stable selections at the front and back", () => {
    expect(reorderGraphicLayerOrder(order, ["B", "D"], "front")).toEqual(["A", "C", "E", "B", "D"]);
    expect(reorderGraphicLayerOrder(order, ["B", "D"], "back")).toEqual(["B", "D", "A", "C", "E"]);
  });

  it("moves disjoint and contiguous selections by one level without inversion", () => {
    expect(reorderGraphicLayerOrder(order, ["B", "D"], "forward")).toEqual(["A", "C", "B", "E", "D"]);
    expect(reorderGraphicLayerOrder(order, ["B", "D"], "backward")).toEqual(["B", "A", "D", "C", "E"]);
    expect(reorderGraphicLayerOrder(order, ["B", "C"], "forward")).toEqual(["A", "D", "B", "C", "E"]);
    expect(reorderGraphicLayerOrder(order, ["B", "C"], "backward")).toEqual(["B", "C", "A", "D", "E"]);
  });

  it("converts a top-first visual insertion index after removing moving members", () => {
    expect(moveGraphicLayerOrderToVisualIndex(order, ["B", "D"], 0)).toEqual(["A", "C", "E", "B", "D"]);
    expect(moveGraphicLayerOrderToVisualIndex(order, ["B", "D"], 3)).toEqual(["B", "D", "A", "C", "E"]);
    expect(moveGraphicLayerOrderToVisualIndex(order, ["C"], 2)).toEqual(order);
  });

  it("handles empty, single, and 32-object orders while preserving both subsets", () => {
    expect(reorderGraphicLayerOrder([], [], "front")).toEqual([]);
    expect(reorderGraphicLayerOrder(["A"], ["A"], "forward")).toEqual(["A"]);
    expect(reorderGraphicLayerOrder(["A", "B"], ["A"], "forward")).toEqual(["B", "A"]);
    expect(reorderGraphicLayerOrder(["A", "B"], ["B"], "backward")).toEqual(["B", "A"]);
    const large = Array.from({ length: 32 }, (_, index) => `object-${index}`);
    const selected = large.filter((_, index) => index % 2 === 1);
    for (const command of ["front", "back", "forward", "backward"] as const) {
      const next = reorderGraphicLayerOrder(large, selected, command);
      expect([...next].sort()).toEqual([...large].sort());
      expect(next.filter((id) => selected.includes(id))).toEqual(selected);
      expect(next.filter((id) => !selected.includes(id))).toEqual(large.filter((id) => !selected.includes(id)));
    }
  });

  it("changes only elementOrder and returns the identical document for no-ops", () => {
    let graphic = createEmptyGraphicV2();
    for (const id of ["a", "b", "c", "d", "e"]) {
      graphic = insertGraphicText(graphic, id).graphic;
    }
    graphic = { ...graphic, readingOrder: ["e", "d", "c", "b", "a"] };
    const elements = graphic.elements;
    const readingOrder = graphic.readingOrder;
    const front = reorderGraphicElements(graphic, ["b", "d"], "front");
    expect(front.elementOrder).toEqual(["a", "c", "e", "b", "d"]);
    expect(front.readingOrder).toBe(readingOrder);
    expect(front.elements).toBe(elements);
    expect(reorderGraphicElements(front, ["b", "d"], "front")).toBe(front);
    expect(canReorderGraphicElements(front, ["b", "d"], "front")).toBe(false);
    expect(moveGraphicElementsToVisualIndex(graphic, ["c"], 2)).toBe(graphic);
    expect(reorderGraphicElements(graphic, [], "back")).toBe(graphic);
    expect(reorderGraphicElements(graphic, ["a"], "back")).toBe(graphic);
  });
});
