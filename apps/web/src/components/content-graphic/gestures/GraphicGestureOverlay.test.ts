import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GraphicGestureOverlay } from "./GraphicGestureOverlay";
import type { GestureItem, GestureViewport } from "./types";

const viewport: GestureViewport = {
  logicalSize: { width: 1600, height: 900 },
  content: { x: 100, y: 50, width: 800, height: 450 },
};

const items: GestureItem[] = [
  {
    id: "bottom",
    rect: { x: 0, y: 0, width: 400, height: 300 },
    zone: { x: 0, y: 0, width: 1600, height: 900 },
    minWidth: 50,
    minHeight: 50,
    groupId: null,
    operations: { move: true, resize: true, ratioLockable: false },
  },
  {
    id: "top",
    rect: { x: 200, y: 100, width: 400, height: 300 },
    zone: { x: 0, y: 0, width: 1600, height: 900 },
    minWidth: 50,
    minHeight: 50,
    groupId: null,
    operations: { move: true, resize: false, ratioLockable: false },
  },
];

function render(overrides: Partial<Parameters<typeof GraphicGestureOverlay>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(GraphicGestureOverlay, {
      items,
      selectedId: "bottom",
      viewport,
      labels: {
        background: "Slide background",
        element: (id) => `Select ${id}`,
        edit: (id) => `Edit ${id}`,
        resizeHandle: (corner) => `Resize ${corner}`,
        rotationHandle: (id) => `Rotate ${id}`,
      },
      onSelect: () => undefined,
      onPreview: () => undefined,
      onCommit: () => undefined,
      onCancel: () => undefined,
      onEditRequest: () => undefined,
      ...overrides,
    }),
  );
}

describe("GraphicGestureOverlay", () => {
  it("renders controlled cards in painting order with logical-to-client geometry", () => {
    const html = render({ selectedId: null });
    expect(html.indexOf('data-gesture-id="bottom"')).toBeLessThan(html.indexOf('data-gesture-id="top"'));
    expect(html).toContain('aria-label="Select bottom"');
    expect(html).toContain('aria-description="Edit bottom"');
    expect(html).toContain("left:100px");
    expect(html).toContain("top:50px");
    expect(html).toContain("width:200px");
    expect(html).toContain("height:150px");
  });

  it("shows eight 10px visuals with 44px targets only for a selected resizable item", () => {
    const html = render();
    expect(html.match(/data-resize-handle=/g)).toHaveLength(8);
    for (const handle of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) {
      expect(html).toContain(`data-resize-handle="${handle}"`);
    }
    expect(html).toContain("h-11 w-11");
    expect(html).toContain("h-2.5 w-2.5");
    expect(html).not.toContain("h-3 w-3");
    expect(render({ selectedId: "top" })).not.toContain("data-resize-handle=");
  });

  it("marks every selected member and removes resize handles from a collective selection", () => {
    const html = render({
      selectedId: null,
      selectedIds: ["bottom", "top"],
      primaryId: "top",
    });
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(2);
    expect(html).toContain("data-gesture-collective-bounds");
    expect(html).not.toContain("data-resize-handle=");
  });

  it("clips plan hit targets separately from the active selection layer", () => {
    const html = render();
    expect(html).toContain("data-gesture-plan-layer");
    expect(html).toContain("overflow:hidden");
    expect(html).toContain("data-gesture-selection-layer");
    expect(html).toContain("z-index:20");
    expect(html.indexOf("data-gesture-plan-layer")).toBeLessThan(html.indexOf("data-gesture-selection-layer"));
  });

  it("keeps empty text visible without intercepting pointer hit-testing", () => {
    const html = render({
      items: items.map((item) => item.id === "top" ? { ...item, hitTest: false } : item),
    });
    expect(html).toContain('data-gesture-id="top"');
    expect(html).toContain("pointer-events:none");
    expect(html).toContain('tabindex="-1"');
  });

  it("keeps selected empty text keyboard focusable with handles but no pointer box", () => {
    const html = render({
      items: items.map((item) => item.id === "bottom" ? { ...item, hitTest: false } : item),
    });
    const bottom = html.match(/<div[^>]*data-gesture-id="bottom"[^>]*>/)?.[0] ?? "";
    expect(bottom).toContain('tabindex="0"');
    expect(bottom).toContain('aria-disabled="false"');
    expect(bottom).toContain("pointer-events:none");
    expect(html).toContain("data-resize-handle=");
  });

  it("leaves editing and disabled zones transparent to pointers and focus", () => {
    const editing = render({ editingId: "bottom" });
    expect(editing).toContain("pointer-events:none");
    expect(editing).toContain('tabindex="-1"');
    expect(editing).not.toContain("data-resize-handle=");
    const disabled = render({ disabled: true });
    expect(disabled).toContain('aria-disabled="true"');
    expect(disabled).not.toContain("data-resize-handle=");
  });

  it("renders a distinct rotation target and connector only for a single rotatable item", () => {
    const rotatable = items.map((item) => ({
      ...item,
      rotation: 45,
      operations: { ...item.operations, rotate: true },
    }));
    const html = render({ items: rotatable });
    expect(html).toContain('data-rotation-handle="bottom"');
    expect(html).toMatch(/<line[^>]*data-rotation-connector/);
    expect(html).toContain('stroke-width="1"');
    expect(html).not.toMatch(/data-rotation-connector[^>]*transform=/);
    expect(html).toContain("h-3.5 w-3.5");
    expect(html).toContain("h-11 w-11");
    expect(html.match(/data-resize-handle=/g)).toHaveLength(8);
    const collective = render({
      items: rotatable,
      selectedId: null,
      selectedIds: ["bottom", "top"],
      primaryId: "top",
    });
    expect(collective).not.toContain("data-rotation-handle=");
    expect(collective).not.toContain("data-resize-handle=");
  });

  it("keeps rotation available when resizing is not allowed", () => {
    const html = render({
      items: items.map((item) => item.id === "top"
        ? { ...item, operations: { ...item.operations, rotate: true } }
        : item),
      selectedId: "top",
    });
    expect(html).toContain('data-rotation-handle="top"');
    expect(html).not.toContain("data-resize-handle=");
  });
});
