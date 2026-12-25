"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

// Reactive 16:9 preview fitted against both width and height, with notes
// outside the observed box. Classic slides keep the 1280×720 reference and
// padding; graphics fill the surface so their renderer owns the only scale.
const REFERENCE_WIDTH = 1280;
const REFERENCE_HEIGHT = 720;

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
          data-slide-stage-surface
          data-slide-stage-graphic={graphic ? "true" : undefined}
          className={graphic
            ? "relative shrink-0 overflow-hidden rounded bg-white shadow-card"
            : "relative shrink-0 overflow-hidden rounded-card border border-line bg-white shadow-card"}
          style={{ width, height }}
        >
          {graphic ? (
            <div className="absolute inset-0 text-ink">{children}</div>
          ) : (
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
          )}
        </div>
      )}
    </div>
  );
}
