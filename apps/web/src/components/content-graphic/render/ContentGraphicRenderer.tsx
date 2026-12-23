"use client";

import React from "react";
import { useEffect, useRef, useState } from "react";
import { contentGraphic } from "@slide-solution/shared";
import { GraphicImage } from "./GraphicImage";
import { GRAPHIC_FONT_FAMILY } from "./shared";
import type { ContentGraphicRendererProps, GraphicViewport } from "./types";

const logicalWidth = contentGraphic.GRAPHIC_SURFACE_WIDTH;
const logicalHeight = contentGraphic.GRAPHIC_SURFACE_HEIGHT;

function hasOverflow(element: Pick<HTMLElement, "scrollWidth" | "scrollHeight" | "clientWidth" | "clientHeight">) {
  return element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1;
}

export function ContentGraphicRenderer(props: ContentGraphicRendererProps) {
  const {
    document: graphic,
    resolveMedia,
    surface = "editor",
    temporaryRects,
    temporaryFocal,
    viewport,
    className,
    onOverflowChange,
    onMediaAvailabilityChange,
  } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const textRefs = useRef(new Map<string, HTMLDivElement>());
  const [measured, setMeasured] = useState<GraphicViewport | null>(null);
  const [overflowIds, setOverflowIds] = useState<readonly string[]>([]);
  const available = viewport ?? measured ?? { width: logicalWidth, height: logicalHeight };
  const scale = Math.max(0, Math.min(available.width / logicalWidth, available.height / logicalHeight));
  const offsetX = (available.width - logicalWidth * scale) / 2;
  const offsetY = (available.height - logicalHeight * scale) / 2;

  useEffect(() => {
    if (viewport || !containerRef.current) return;
    const container = containerRef.current;
    const update = () => {
      const bounds = container.getBoundingClientRect();
      setMeasured({ width: bounds.width, height: bounds.height });
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(container);
    return () => observer.disconnect();
  }, [viewport]);

  useEffect(() => {
    let cancelled = false;
    let frame = 0;
    const measure = () => {
      if (cancelled) return;
      const next = graphic.elementOrder.filter((id) => {
        const element = textRefs.current.get(id);
        return element ? hasOverflow(element) : false;
      });
      setOverflowIds((current) =>
        current.length === next.length && current.every((id, index) => id === next[index])
          ? current
          : next,
      );
    };
    const schedule = () => {
      if (cancelled) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    schedule();
    if (typeof document !== "undefined" && "fonts" in document) {
      void document.fonts.ready.then(schedule);
    }
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [graphic, temporaryRects, scale]);

  useEffect(() => {
    onOverflowChange?.(overflowIds);
  }, [overflowIds, onOverflowChange]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ position: "relative", width: "100%", height: viewport?.height ?? "100%", overflow: "hidden" }}
    >
      <div
        data-graphic-viewport="true"
        style={{
          position: "absolute",
          left: offsetX,
          top: offsetY,
          width: logicalWidth * scale,
          height: logicalHeight * scale,
        }}
      >
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: logicalWidth,
            height: logicalHeight,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
            background: graphic.background,
            fontFamily: GRAPHIC_FONT_FAMILY,
          }}
        >
          {graphic.elementOrder.map((id) => {
            const element = graphic.elements[id];
            if (!element) return null;
            const rect = temporaryRects?.[id] ?? element.rect;
            if (element.kind === "image") {
              return (
                <GraphicImage
                  key={id}
                  element={element}
                  rect={rect}
                  focal={temporaryFocal?.[id]}
                  resolveMedia={resolveMedia}
                  surface={surface}
                  onMediaAvailabilityChange={onMediaAvailabilityChange}
                />
              );
            }
            return (
              <div
                key={id}
                ref={(node) => {
                  if (node) textRefs.current.set(id, node);
                  else textRefs.current.delete(id);
                }}
                data-element-id={id}
                data-overflow={overflowIds.includes(id) ? "true" : undefined}
                style={{
                  position: "absolute",
                  left: rect.x,
                  top: rect.y,
                  width: rect.width,
                  height: rect.height,
                  color: element.color,
                  fontSize: element.fontSize,
                  lineHeight: element.lineHeight,
                  textAlign: element.align,
                  whiteSpace: "pre-wrap",
                  overflowWrap: "anywhere",
                  overflow: "visible",
                }}
              >
                {element.paragraphs.map((paragraph, paragraphIndex) => (
                  <div key={paragraphIndex} style={{ minHeight: "1em" }}>
                    {paragraph.segments.length === 0
                      ? React.createElement("br")
                      : paragraph.segments.map((segment, segmentIndex) => (
                          <span
                            key={segmentIndex}
                            style={{
                              fontWeight: segment.bold ? 700 : 400,
                              fontStyle: segment.italic ? "italic" : "normal",
                            }}
                          >
                            {segment.text}
                          </span>
                        ))}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
