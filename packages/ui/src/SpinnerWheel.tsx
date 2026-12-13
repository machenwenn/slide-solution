"use client";

import { useEffect, useRef } from "react";

import {
  computeSpinTarget,
  easeOutQuint,
  normalizeAngle,
  SPIN_DURATION_MS,
  spinOffsetDeg,
  tPlural,
  WHEEL_IDLE_DEG_PER_SEC,
  type WheelSegment,
} from "@slide-solution/shared";

// Presentational spinner wheel (canvas). It never decides anything: the winner
// is drawn server-side and passed as `targetIndex`; `spinKey` (server
// timestamp of the draw) restarts the animation on every new draw, even when
// the same segment wins twice in a row. Segments carry their own color, so
// every screen renders the identical wheel.
//
// Motion model: at rest the wheel turns very slowly (idle loop); a launched
// spin starts from the current angle at full speed and decelerates
// (easeOutQuint) until the winner segment sits under the pointer, then
// `onSpinEnd` fires so callers can reveal the winner name.

export interface SpinnerWheelProps {
  segments: WheelSegment[];
  /** Index of the winning segment (null = no spin). */
  targetIndex: number | null;
  /** Server timestamp of the draw; changes on every draw, triggers the spin. */
  spinKey: number | null;
  size?: number;
  spinDurationMs?: number;
  /** Idle rotation speed in deg/s at rest. */
  idleDegPerSec?: number;
  /** Fires when the spin animation reaches its final angle. */
  onSpinEnd?: (index: number) => void;
}

const MAX_LABEL_LENGTH = 14;
const WHEEL_BACKGROUND = "#ffffff";

export function SpinnerWheel({
  segments,
  targetIndex,
  spinKey,
  size = 320,
  spinDurationMs = SPIN_DURATION_MS,
  idleDegPerSec = WHEEL_IDLE_DEG_PER_SEC,
  onSpinEnd,
}: SpinnerWheelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const angleRef = useRef(0);
  const spinningRef = useRef(false);
  const drawRef = useRef<(angleDeg: number) => void>(() => {});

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
    // white background, always — the wheel is a white disc that fills with
    // colored segments as participants join
    ctx.beginPath();
    ctx.arc(0, 0, r - 4, 0, 2 * Math.PI);
    ctx.fillStyle = WHEEL_BACKGROUND;
    ctx.fill();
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
    ctx.fillStyle = WHEEL_BACKGROUND;
    ctx.fill();
    ctx.strokeStyle = "#111827";
    ctx.lineWidth = 2;
    ctx.stroke();
  };

  // Keep the draw closure current (segments/size change as participants join).
  useEffect(() => {
    drawRef.current = draw;
  });

  // Idle loop: at rest the wheel rotates very slowly. Paused while a spin runs.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      if (!spinningRef.current) {
        angleRef.current += (idleDegPerSec * dt) / 1000;
        drawRef.current(angleRef.current);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [idleDegPerSec]);

  // Spin animation: runs when spinKey changes to a fresh non-null draw. Starts
  // from the current angle (momentum from the idle rotation is preserved).
  useEffect(() => {
    if (spinKey === null || targetIndex === null || segments.length === 0) return;
    if (targetIndex < 0 || targetIndex >= segments.length) return;
    const from = angleRef.current;
    // deterministic offset derived from the server draw timestamp: every screen
    // stops at the same angle, inside the winner's segment
    const to = computeSpinTarget(
      from,
      targetIndex,
      segments.length,
      5,
      spinOffsetDeg(spinKey, segments.length),
    );
    // Reconnect / late join on an already-finished spin: jump to the final
    // angle instead of replaying the animation.
    if (spinKey + spinDurationMs <= Date.now()) {
      spinningRef.current = false;
      angleRef.current = to;
      draw(to);
      onSpinEnd?.(targetIndex);
      return;
    }
    spinningRef.current = true;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const elapsed = Math.min(1, (now - start) / spinDurationMs);
      const angle = from + (to - from) * easeOutQuint(elapsed);
      angleRef.current = angle;
      draw(angle);
      if (elapsed < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        spinningRef.current = false;
        angleRef.current = to;
        draw(to);
        onSpinEnd?.(targetIndex);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      spinningRef.current = false;
    };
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
        aria-label={tPlural("wheel.aria", segments.length)}
      />
      <span className="sr-only" data-testid="wheel-angle">
        {/* eslint-disable-next-line react-hooks/refs -- test hook: exposes the live wheel angle to tests */}
        {normalizeAngle(angleRef.current)}
      </span>
    </div>
  );
}
