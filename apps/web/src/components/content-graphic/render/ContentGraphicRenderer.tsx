"use client";

import React from "react";
import { useEffect, useRef, useState } from "react";
import { contentGraphic } from "@slide-solution/shared";
import { GraphicImage } from "./GraphicImage";
import { GRAPHIC_FONT_FAMILY } from "./shared";
import type { ContentGraphicRendererProps, GraphicViewport } from "./types";

const logicalWidth = contentGraphic.GRAPHIC_SURFACE_WIDTH;
const logicalHeight = contentGraphic.GRAPHIC_SURFACE_HEIGHT;

export function ContentGraphicRenderer(props: ContentGraphicRendererProps) {
  const {
    document: graphic,
    resolveMedia,
    surface = "editor",
    temporaryRects,
    temporaryRotations,
    viewport,
    viewportRef,
    diagnostics = true,
    className,
    onMediaAvailabilityChange,
  } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<GraphicViewport | null>(null);
  const available = viewport ?? measured ?? { width: logicalWidth, height: logicalHeight };
  const scale = Math.max(0, Math.min(available.width / logicalWidth, available.height / logicalHeight));
  const offsetX = (available.width - logicalWidth * scale) / 2;
  const offsetY = (available.height - logicalHeight * scale) / 2;
  const paintOrder = contentGraphic.graphicPaintOrder(graphic);
  const domOrder = graphic.schemaVersion === 2 ? graphic.readingOrder : paintOrder;
  const depthById = new Map(paintOrder.map((id, index) => [id, index] as const));

  // The largest visible image receives high fetch priority so the primary
  // content paints first. Secondary images stay at auto priority.
  const largestImageId = (() => {
    let best: string | null = null;
    let bestArea = 0;
    for (const id of domOrder) {
      const element = graphic.elements[id];
      if (!element || element.kind !== "image" || !element.assetId) continue;
      const rect = temporaryRects?.[id] ?? element.rect;
      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        best = id;
      }
    }
    return best;
  })();

  useEffect(() => {
    if (viewport || !containerRef.current) return;
    const container = containerRef.current;
    const update = () => {
      setMeasured({ width: container.clientWidth, height: container.clientHeight });
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(container);
    return () => observer.disconnect();
  }, [viewport]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{
        position: "relative",
        width: "100%",
        height: viewport?.height ?? "100%",
        overflow: "hidden",
        background: graphic.background,
      }}
    >
      <div
        ref={viewportRef}
        data-graphic-viewport={diagnostics ? "true" : undefined}
        style={{
          position: "absolute",
          left: offsetX,
          top: offsetY,
          width: logicalWidth * scale,
          height: logicalHeight * scale,
          overflow: "hidden",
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
          {domOrder.map((id) => {
            const element = graphic.elements[id];
            if (!element) return null;
            const rect = temporaryRects?.[id] ?? element.rect;
            const rotation = temporaryRotations?.[id] ?? ("rotation" in element ? element.rotation : 0);
            const stackOrder = graphic.schemaVersion === 2 ? depthById.get(id) : undefined;
            const transform = rotation === 0 ? undefined : `rotate(${rotation}deg)`;
            const transformOrigin = rotation === 0 ? undefined : "center";
            if (element.kind === "image") {
              return (
                <GraphicImage
                  key={id}
                  element={element}
                  rect={rect}
                  resolveMedia={resolveMedia}
                  surface={surface}
                  diagnostics={diagnostics}
                  rotation={rotation}
                  stackOrder={stackOrder}
                  fetchPriority={id === largestImageId ? "high" : "auto"}
                  onMediaAvailabilityChange={onMediaAvailabilityChange}
                />
              );
            }
            return (
              <div
                key={id}
                data-element-id={diagnostics ? id : undefined}
                style={{
                  zIndex: stackOrder,
                  position: "absolute",
                  transform,
                  transformOrigin,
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
