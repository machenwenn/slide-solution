import { describe, expect, it } from "vitest";
import { createGraphicPreset, graphicHitTestOrder, graphicPaintOrder } from "./index";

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
});
