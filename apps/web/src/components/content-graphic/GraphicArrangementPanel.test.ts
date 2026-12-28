import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { contentGraphic } from "@slide-solution/shared";
import { describe, expect, it } from "vitest";
import { GraphicEditorContext, type GraphicEditorContextValue } from "../../lib/graphic-editor-context";
import { GraphicArrangementPanel } from "./GraphicArrangementPanel";

function fixture(count = 3, width = 200): contentGraphic.GraphicContentV2 {
  let graphic = contentGraphic.createEmptyGraphicV2();
  const ids = Array.from({ length: count }, (_, index) => `object-${index}`);
  for (const id of ids) graphic = contentGraphic.insertGraphicText(graphic, id, { text: id }).graphic;
  return contentGraphic.graphicContentV2Schema.parse({
    ...graphic,
    elements: Object.fromEntries(ids.map((id, index) => [id, {
      ...graphic.elements[id],
      rect: { x: index * (width + 200), y: index * 300, width, height: 100 },
      rotation: 0,
    }])),
    elementOrder: ids,
    readingOrder: ids,
  });
}

function context(overrides: Partial<GraphicEditorContextValue> = {}): GraphicEditorContextValue {
  return {
    slideId: "slide",
    writesEnabled: true,
    contentWritesEnabled: true,
    mediaWritesEnabled: true,
    selectedElementId: "object-0",
    selectedElementIds: ["object-0"],
    primaryElementId: "object-0",
    editingElementId: null,
    multiSelectMode: false,
    alignmentTarget: "slide",
    setAlignmentTarget: () => undefined,
    magnetismEnabled: true,
    setMagnetismEnabled: () => undefined,
    selectElement: () => undefined,
    selectElements: () => undefined,
    editElement: () => undefined,
    setMultiSelectMode: () => undefined,
    escapeSelection: () => undefined,
    selectAllElements: () => undefined,
    duplicateElements: () => undefined,
    deleteElements: () => undefined,
    registerElementCommands: () => () => undefined,
    trackOperation: (promise) => promise,
    openProperties: () => undefined,
    mediaCapabilities: {
      acceptedMimeTypes: ["image/png"],
      acceptedExtensions: [".png"],
      maxInputBytes: 1000,
      maxAnimationFrames: 1,
    },
    openImagePicker: () => undefined,
    registerImagePicker: () => () => undefined,
    ...overrides,
  };
}

function render(
  graphic: contentGraphic.GraphicContentV2,
  selectedIds: readonly string[],
  editor = context(),
  disabled = false,
) {
  return renderToStaticMarkup(createElement(
    GraphicEditorContext.Provider,
    { value: editor },
    createElement(GraphicArrangementPanel, {
      graphic,
      selectedIds,
      disabled,
      onArrange: () => null,
    }),
  ));
}

describe("GraphicArrangementPanel", () => {
  it("renders six object commands, the active target, and the magnetism toggle", () => {
    const graphic = fixture();
    const html = render(graphic, ["object-0", "object-1", "object-2"], context({
      alignmentTarget: "selection",
      magnetismEnabled: false,
    }));
    expect(html.match(/data-graphic-align=/g)).toHaveLength(6);
    expect(html).toContain('data-graphic-arrangement-target');
    expect(html).toContain('value="selection" selected=""');
    expect(html).toContain('data-graphic-magnetism-toggle');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain("Enable movement guides");
    expect(html).not.toContain("data-graphic-distribution-error");
  });

  it("disables distribution below three objects with a localized explanation", () => {
    const graphic = fixture(2);
    const html = render(graphic, ["object-0", "object-1"]);
    expect(html.match(/data-graphic-distribution-error=/g)).toHaveLength(2);
    expect(html).toContain("Distribution requires at least three objects.");
    const distribute = html.match(/<button[^>]*data-graphic-distribute="x"[^>]*>/)?.[0] ?? "";
    expect(distribute).toContain('disabled=""');
    const align = html.match(/<button[^>]*data-graphic-align="left"[^>]*>/)?.[0] ?? "";
    expect(align).not.toContain('disabled=""');
  });

  it("disables negative distribution and keeps local tool controls available when read-only", () => {
    const graphic = fixture(3, 800);
    const html = render(graphic, ["object-0", "object-1", "object-2"], context(), true);
    expect(html).toContain("There is not enough space for non-overlapping distribution.");
    const align = html.match(/<button[^>]*data-graphic-align="left"[^>]*>/)?.[0] ?? "";
    expect(align).toContain('disabled=""');
    const target = html.match(/<select[^>]*data-graphic-arrangement-target[^>]*>/)?.[0] ?? "";
    expect(target).not.toContain('disabled=""');
    const toggle = html.match(/<button[^>]*data-graphic-magnetism-toggle[^>]*>/)?.[0] ?? "";
    expect(toggle).not.toContain('disabled=""');
  });
});
