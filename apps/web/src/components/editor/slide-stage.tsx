"use client";

import { useCallback, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { GraphicEditorContext } from "@/lib/graphic-editor-context";
import {
  computeStageGeometry,
  STAGE_EDITING_GUTTER,
  STAGE_REFERENCE_HEIGHT,
  STAGE_REFERENCE_WIDTH,
} from "./slide-stage-geometry";

// Reactive 16:9 preview fitted against both width and height, with notes
// outside the observed box. Every slide type shares one outer frame
// (rounded-stage, 1px line border, white background): the border wraps a 16:9
// content box, so classic slides keep their 1280×720 reference
// and graphics fill the same inner rectangle with their own fit.
export function SlideStage({
  children,
  graphic = false,
  workspaceRef,
}: {
  children: ReactNode;
  graphic?: boolean;
  workspaceRef?: RefObject<HTMLDivElement | null>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const backgroundPressRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    moved: boolean;
    ended: boolean;
  } | null>(null);
  const composingRef = useRef(false);
  const graphicEditor = useContext(GraphicEditorContext);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const setContainerRef = useCallback((node: HTMLDivElement | null) => {
    containerRef.current = node;
    if (workspaceRef) workspaceRef.current = node;
  }, [workspaceRef]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setBox({ width: rect.width, height: rect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const geometry = computeStageGeometry(box, graphic ? STAGE_EDITING_GUTTER : 0);
  const { frameWidth, frameHeight, contentWidth, scale } = geometry;

  return (
    <div
      ref={setContainerRef}
      data-graphic-workspace={graphic ? "true" : undefined}
      tabIndex={graphic ? 0 : undefined}
      onPointerDown={(event) => {
        backgroundPressRef.current = null;
        if (!graphic || !graphicEditor || event.button !== 0 || !event.isPrimary ||
          event.target !== event.currentTarget || composingRef.current) return;
        backgroundPressRef.current = {
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          moved: false,
          ended: false,
        };
      }}
      onPointerMove={(event) => {
        const press = backgroundPressRef.current;
        if (!press || press.pointerId !== event.pointerId) return;
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) {
          press.moved = true;
        }
      }}
      onPointerUp={(event) => {
        const press = backgroundPressRef.current;
        if (!press || press.pointerId !== event.pointerId) return;
        if (press.moved || event.target !== event.currentTarget) {
          backgroundPressRef.current = null;
          return;
        }
        press.ended = true;
      }}
      onPointerCancel={() => { backgroundPressRef.current = null; }}
      onLostPointerCapture={() => {
        if (backgroundPressRef.current && !backgroundPressRef.current.ended) {
          backgroundPressRef.current = null;
        }
      }}
      onWheel={() => { backgroundPressRef.current = null; }}
      onScrollCapture={() => { backgroundPressRef.current = null; }}
      onDragStart={() => { backgroundPressRef.current = null; }}
      onCompositionStart={() => {
        composingRef.current = true;
        backgroundPressRef.current = null;
      }}
      onCompositionEnd={() => { composingRef.current = false; }}
      onClick={(event) => {
        const press = backgroundPressRef.current;
        backgroundPressRef.current = null;
        if (!graphic || !graphicEditor || !press || !press.ended || press.moved ||
          event.target !== event.currentTarget || event.button !== 0 || composingRef.current) return;
        if (graphicEditor.selectedElementIds.length === 0 && !graphicEditor.editingElementId) return;
        graphicEditor.selectElement(null);
      }}
      className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden"
    >
      {contentWidth > 0 && geometry.contentHeight > 0 && (
        <div
          data-slide-stage-surface
          data-slide-stage-graphic={graphic ? "true" : undefined}
          className="relative shrink-0 overflow-hidden rounded-stage border border-line bg-white"
          style={{ width: frameWidth, height: frameHeight }}
        >
          {graphic ? (
            <div className="absolute inset-0 text-ink">{children}</div>
          ) : (
            <div
              style={{
                width: STAGE_REFERENCE_WIDTH,
                height: STAGE_REFERENCE_HEIGHT,
                transform: `scale(${scale})`,
                transformOrigin: "top left",
              }}
              className="flex flex-col items-center justify-center overflow-hidden bg-canvas p-8 text-ink"
            >
              {children}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
