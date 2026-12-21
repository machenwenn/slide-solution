"use client";

// CSS equivalent of React Bits "DotGrid" (reactbits.dev/r/DotGrid-TS-TW) for a
// static projector background: the original is an interactive WebGL jelly grid
// reacting to the pointer, which a big screen does not need. A radial-gradient
// dot pattern is the equivalent at a fraction of the cost (DESIGN.md: "CSS
// first when equivalent"), with a gentle fade-in disabled under
// prefers-reduced-motion.

import type { CSSProperties } from "react";

export interface DotGridProps {
  dotSize?: number;
  gap?: number;
  color?: string;
  className?: string;
  style?: CSSProperties;
}

export default function DotGrid({
  dotSize = 2,
  gap = 26,
  color = "rgb(148 160 255 / 0.28)",
  className = "",
  style,
}: DotGridProps) {
  return (
    <div
      aria-hidden="true"
      className={`reactbits-dotgrid pointer-events-none absolute inset-0 ${className}`.trim()}
      style={{
        backgroundImage: `radial-gradient(${color} ${dotSize}px, transparent ${dotSize}px)`,
        backgroundSize: `${gap}px ${gap}px`,
        ...style,
      }}
    />
  );
}
