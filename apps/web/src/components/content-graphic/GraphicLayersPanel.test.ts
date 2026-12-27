import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { contentGraphic } from "@slide-solution/shared";
import { GraphicLayersPanel } from "./GraphicLayersPanel";

function fixture(): contentGraphic.GraphicContentV2 {
  let graphic = contentGraphic.createEmptyGraphicV2();
  graphic = contentGraphic.insertGraphicText(graphic, "text", { text: "Covered text" }).graphic;
  graphic = contentGraphic.insertGraphicImage(graphic, "image").graphic;
  graphic = contentGraphic.insertGraphicText(graphic, "empty").graphic;
  return contentGraphic.graphicContentV2Schema.parse({
    ...graphic,
    elements: {
      ...graphic.elements,
      text: { ...graphic.elements.text, rect: { x: 0, y: 0, width: 400, height: 100 } },
      image: {
        ...graphic.elements.image,
        alt: "Image alt",
        rect: { x: -20, y: 0, width: 400, height: 100 },
        rotation: 45,
      },
      empty: { ...graphic.elements.empty, rect: { x: 0, y: 200, width: 400, height: 100 } },
    },
    elementOrder: ["text", "image", "empty"],
    readingOrder: ["empty", "image", "text"],
  });
}

function render(graphic: contentGraphic.GraphicContentV2, selectedIds: readonly string[] = ["text"]) {
  return renderToStaticMarkup(createElement(GraphicLayersPanel, {
    graphic,
    selectedIds,
    disabled: false,
    scopeId: "slide",
    onSelect: () => undefined,
    onCommand: () => undefined,
    onDrop: () => undefined,
  }));
}

describe("GraphicLayersPanel", () => {
  it("renders front-first rows with excerpts, fallback labels, and empty/off-plan flags", () => {
    const html = render(fixture());
    expect(html.indexOf('data-graphic-layer-row="empty"')).toBeLessThan(html.indexOf('data-graphic-layer-row="image"'));
    expect(html.indexOf('data-graphic-layer-row="image"')).toBeLessThan(html.indexOf('data-graphic-layer-row="text"'));
    expect(html).toContain("Covered text");
    expect(html).toContain("Image alt");
    expect(html).toContain("Object 1");
    expect(html).toContain("Empty");
    expect(html).toContain("Off plan");
    expect(html).toContain('data-graphic-layer-kind="image"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).not.toContain("/tmp");
    expect(html).not.toContain("storageKey");
  });

  it("disables only no-op boundaries and shows add guidance for an empty composition", () => {
    const html = render(fixture());
    const back = html.match(/<button[^>]*data-graphic-layer-command="back"[^>]*>/)?.[0] ?? "";
    const front = html.match(/<button[^>]*data-graphic-layer-command="front"[^>]*>/)?.[0] ?? "";
    expect(back).toContain('disabled=""');
    expect(front).not.toContain('disabled=""');
    const empty = render(contentGraphic.createEmptyGraphicV2(), []);
    expect(empty).toContain("No objects yet. Use the add actions above.");
    expect(empty).not.toContain("data-graphic-layer-row");
  });
});
