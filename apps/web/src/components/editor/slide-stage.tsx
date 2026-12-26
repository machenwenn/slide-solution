"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  computeStageGeometry,
  STAGE_REFERENCE_HEIGHT,
  STAGE_REFERENCE_WIDTH,
} from "./slide-stage-geometry";

// Reactive 16:9 preview fitted against both width and height, with notes
// outside the observed box. Every slide type shares one outer frame
// (rounded-card, 1px line border, white background, card shadow): the border
// wraps a 16:9 content box, so classic slides keep their 1280×720 reference
// and graphics fill the same inner rectangle with their own fit.
export function SlideStage({ children, graphic = false }: { children: ReactNode; graphic?: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });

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

  const geometry = computeStageGeometry(box);
  const { frameWidth, frameHeight, contentWidth, scale } = geometry;

  return (
    <div
      ref={containerRef}
      className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden"
    >
      {contentWidth > 0 && geometry.contentHeight > 0 && (
        <div
          data-slide-stage-surface
          data-slide-stage-graphic={graphic ? "true" : undefined}
          className="relative shrink-0 overflow-hidden rounded-card border border-line bg-white shadow-card"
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
