"use client";

import { useEffect, useRef } from "react";
import {
  computeSpinTarget,
  easeOutQuint,
  normalizeAngle,
  type WheelSegment,
} from "@slide-solution/shared";

// Presentational spinner wheel (canvas). It never decides anything: the winner
// is drawn server-side and passed as `targetIndex`; `spinKey` (server
// timestamp of the draw) restarts the animation on every new draw, even when
// the same segment wins twice in a row. Segments carry their own color, so
// every screen renders the identical wheel.

export interface SpinnerWheelProps {
  segments: WheelSegment[];
  /** Index of the winning segment (null = no spin). */
  targetIndex: number | null;
  /** Changes on every draw; triggers the spin animation. */
  spinKey: number | null;
  size?: number;
  spinDurationMs?: number;
  onSpinEnd?: (index: number) => void;
}

const MAX_LABEL_LENGTH = 14;

export function SpinnerWheel({
  segments,
  targetIndex,
  spinKey,
  size = 320,
  spinDurationMs = 4500,
  onSpinEnd,
}: SpinnerWheelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const angleRef = useRef(0);

  const draw = (angleDeg: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = 2; // retina
    const r = size / 2;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.translate(r, r);
    ctx.rotate((angleDeg * Math.PI) / 180);
    const count = segments.length;
    if (count > 0) {
      const seg = (2 * Math.PI) / count;
      for (let i = 0; i < count; i++) {
        const segment = segments[i];
        if (!segment) continue;
        const start = i * seg;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, r - 4, start, start + seg);
        ctx.closePath();
        ctx.fillStyle = segment.color;
        ctx.fill();
        ctx.strokeStyle = "rgba(0,0,0,0.25)";
        ctx.stroke();
        // label along the segment bisector
        ctx.save();
        ctx.rotate(start + seg / 2);
        ctx.textAlign = "right";
        ctx.fillStyle = "#ffffff";
        ctx.font = `600 ${Math.max(11, Math.min(16, size / 22))}px system-ui, sans-serif`;
        const label =
          segment.label.length > MAX_LABEL_LENGTH
            ? `${segment.label.slice(0, MAX_LABEL_LENGTH - 1)}…`
            : segment.label;
        ctx.fillText(label, r - 14, 5);
        ctx.restore();
      }
    }
    ctx.restore();
    // hub
    ctx.beginPath();
    ctx.arc(r, r, Math.max(10, size / 16), 0, 2 * Math.PI);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#111827";
    ctx.lineWidth = 2;
    ctx.stroke();
  };

  // Redraw when segments or size change (idle wheel).
  useEffect(() => {
    draw(angleRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segments, size]);

  // Spin animation: runs when spinKey changes to a fresh non-null draw.
  useEffect(() => {
    if (spinKey === null || targetIndex === null || segments.length === 0) return;
    if (targetIndex < 0 || targetIndex >= segments.length) return;
    const from = angleRef.current;
    const to = computeSpinTarget(from, targetIndex, segments.length);
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / spinDurationMs);
      const angle = from + (to - from) * easeOutQuint(t);
      angleRef.current = angle;
      draw(angle);
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        angleRef.current = to;
        draw(to);
        onSpinEnd?.(targetIndex);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spinKey]);

  return (
    <div
      className="relative inline-block"
      style={{ width: size, height: size, maxWidth: "90vw", maxHeight: "90vw" }}
    >
      {/* fixed pointer at the top */}
      <div
        className="absolute -top-3 left-1/2 z-10 -translate-x-1/2 text-3xl text-gray-200"
        aria-hidden
      >
        ▼
      </div>
      <canvas
        ref={canvasRef}
        width={size * 2}
        height={size * 2}
        style={{ width: "100%", height: "100%" }}
        className="rounded-full border-4 border-gray-200"
        role="img"
        aria-label={`Wheel with ${segments.length} participant(s)`}
      />
      <span className="sr-only" data-testid="wheel-angle">
        {normalizeAngle(angleRef.current)}
      </span>
    </div>
  );
}
