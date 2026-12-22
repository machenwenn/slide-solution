"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

// Reactive preview stage (spec §5): a white 16:9 surface with a light border
// and a discrete shadow, centered in the available space and fitted against
// BOTH width and height (the notes area below is outside the observed box).
// Rendering uses a common 1280×720 reference with a uniform scale transform:
// no deformation, no scrolling inside the slide, and the projection
// components render exactly like on a 1280×720 projector.
const REFERENCE_WIDTH = 1280;
const REFERENCE_HEIGHT = 720;

export function SlideStage({ children }: { children: ReactNode }) {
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

  const width = Math.max(0, Math.min(box.width, (box.height * 16) / 9));
  const height = (width * 9) / 16;
  const scale = width / REFERENCE_WIDTH;

  return (
    <div
      ref={containerRef}
      className="flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden"
    >
      {width > 0 && height > 0 && (
        <div
          className="relative shrink-0 overflow-hidden rounded-card border border-line bg-white shadow-card"
          style={{ width, height }}
        >
          <div
            style={{
              width: REFERENCE_WIDTH,
              height: REFERENCE_HEIGHT,
              transform: `scale(${scale})`,
              transformOrigin: "top left",
            }}
            className="flex flex-col items-center justify-center overflow-hidden bg-canvas p-8 text-ink"
          >
            {children}
          </div>
        </div>
      )}
    </div>
  );
}
