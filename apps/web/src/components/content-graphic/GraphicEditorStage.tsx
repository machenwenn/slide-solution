"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { contentGraphic, currentGraphic, t } from "@slide-solution/shared";
import { graphicRoleName, useGraphicEditor } from "@/lib/graphic-editor-context";
import { graphicElementText, patchGraphicRects } from "@/lib/graphic-editing";
import type { EditorSlide } from "@/components/slides/types";
import { GraphicContentView } from "./GraphicContentView";
import { GraphicGestureOverlay } from "./gestures/GraphicGestureOverlay";
import type { GestureRectangles, GestureViewport } from "./gestures/types";
import { useGraphicCommit } from "./useGraphicCommit";

type GraphicContentV1 = contentGraphic.GraphicContentV1;

interface OverlayGeometry {
  readonly viewport: GestureViewport;
  readonly clipPath: string;
}

function rectField(graphic: GraphicContentV1, elementId: string | null): string {
  if (!elementId) return "graphic:rects";
  const constraints = contentGraphic.getElementConstraints(graphic, elementId);
  return `graphic:${constraints.groupId ?? elementId}:rect`;
}

export function GraphicEditorStage({ deckId, slide }: { deckId: string; slide: EditorSlide }) {
  const { stageData, commit } = useGraphicCommit(deckId, slide);
  const editor = useGraphicEditor();
  const graphic = currentGraphic(stageData.graphic);
  const containerRef = useRef<HTMLDivElement>(null);
  const [temporaryRects, setTemporaryRects] = useState<GestureRectangles | null>(null);
  const [geometry, setGeometry] = useState<OverlayGeometry | null>(null);

  useEffect(() => {
    let frame: number | null = null;
    const update = () => {
      const element = containerRef.current?.querySelector<HTMLElement>("[data-graphic-viewport='true']");
      if (!element) return;
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        setGeometry(null);
        return;
      }
      const next: OverlayGeometry = {
        viewport: {
          logicalSize: {
            width: contentGraphic.GRAPHIC_SURFACE_WIDTH,
            height: contentGraphic.GRAPHIC_SURFACE_HEIGHT,
          },
          content: {
            x: rect.left,
            y: rect.top,
            width: rect.width,
            height: rect.height,
          },
        },
        clipPath: `inset(${rect.top}px ${window.innerWidth - rect.right}px ${window.innerHeight - rect.bottom}px ${rect.left}px)`,
      };
      setGeometry((current) => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    };
    const schedule = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        update();
      });
    };
    schedule();
    const observer = new ResizeObserver(schedule);
    const container = containerRef.current;
    if (container) {
      observer.observe(container);
      if (container.parentElement) observer.observe(container.parentElement);
    }
    const visualViewport = window.visualViewport;
    window.addEventListener("resize", schedule);
    window.addEventListener("focus", schedule);
    document.addEventListener("scroll", schedule, true);
    visualViewport?.addEventListener("resize", schedule);
    visualViewport?.addEventListener("scroll", schedule);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("focus", schedule);
      document.removeEventListener("scroll", schedule, true);
      visualViewport?.removeEventListener("resize", schedule);
      visualViewport?.removeEventListener("scroll", schedule);
    };
  }, [slide.id, editor.selectedElementId, editor.editingElementId]);

  const items = useMemo(() => {
    if (!graphic) return [];
    return contentGraphic.graphicHitTestOrder(graphic).reverse().flatMap((id) => {
      const element = graphic.elements[id];
      if (!element) return [];
      const constraints = contentGraphic.getElementConstraints(graphic, id);
      return [{
        id,
        rect: element.rect,
        zone: constraints.zone,
        minWidth: constraints.minWidth,
        minHeight: constraints.minHeight,
        groupId: constraints.groupId,
        operations: constraints.operations,
        hitTest: element.kind !== "text" || graphicElementText(element).trim().length > 0,
      }];
    });
  }, [graphic]);

  if (!graphic) {
    return <GraphicContentView data={stageData} surface="editor" slideId={slide.id} className="h-full w-full" />;
  }

  const roleName = (id: string) => {
    const element = graphic.elements[id];
    return element ? graphicRoleName(element.role) : id;
  };
  const overlay = geometry && typeof document !== "undefined" ? createPortal(
    <div
      data-graphic-editor-overlay
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 20,
        clipPath: geometry.clipPath,
        pointerEvents: "none",
      }}
    >
      <GraphicGestureOverlay
        items={items}
        selectedId={editor.selectedElementId}
        editingId={editor.editingElementId}
        disabled={!editor.writesEnabled}
        viewport={geometry.viewport}
        labels={{
          background: t("editor.graphic_background"),
          element: (id) => t("editor.graphic_select_element", { element: roleName(id) }),
          edit: (id) => t("editor.graphic_edit_element", { element: roleName(id) }),
          resizeHandle: (corner) => t("editor.graphic_resize_corner", { corner }),
        }}
        scopeId={slide.id}
        onSelect={editor.selectElement}
        onPreview={setTemporaryRects}
        onCancel={() => setTemporaryRects(null)}
        onEditRequest={(elementId) => {
          if (graphic.elements[elementId]?.kind === "image") editor.openImagePicker(elementId);
          else editor.editElement(elementId);
        }}
        onCommit={(gesture) => {
          setTemporaryRects(null);
          commit(
            patchGraphicRects(graphic, gesture.after),
            [rectField(graphic, editor.selectedElementId)],
          );
        }}
      />
    </div>,
    document.body,
  ) : null;

  return (
    <div ref={containerRef} className="relative h-full min-h-0 w-full flex-1">
      <GraphicContentView
        data={stageData}
        surface="editor"
        slideId={slide.id}
        temporaryRects={temporaryRects ?? undefined}
        className="h-full w-full"
      />
      {overlay}
    </div>
  );
}
