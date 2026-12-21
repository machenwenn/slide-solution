"use client";

// Adapted from React Bits "CountUp" (reactbits.dev/r/CountUp-TS-TW), count mode.
// React Bits implements this with motion's `animate` + `useInView`; we keep the
// same behavior (spring-free easeOut count, respects prefers-reduced-motion)
// with the subset of props the projector needs. Never use on the slide timer:
// the countdown stays server-synced only.

import { animate, motion, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { useEffect } from "react";

export interface CountUpProps {
  to: number;
  from?: number;
  /** Animation length in seconds. */
  duration?: number;
  delay?: number;
  separator?: string;
  className?: string;
}

const group = (int: string, separator: string) =>
  separator ? int.replace(/\B(?=(\d{3})+(?!\d))/g, separator) : int;

export default function CountUp({
  to,
  from = 0,
  duration = 1.2,
  delay = 0,
  separator = "",
  className = "",
}: CountUpProps) {
  const reduced = useReducedMotion();
  const value = useMotionValue(from);
  const text = useTransform(value, (latest) =>
    group(String(Math.round(latest)), separator),
  );

  useEffect(() => {
    if (reduced) {
      value.set(to);
      return;
    }
    const controls = animate(value, to, {
      duration,
      delay,
      ease: [0.33, 1, 0.68, 1],
    });
    return () => controls.stop();
  }, [to, from, duration, delay, reduced, value]);

  return (
    <span className={`tabular-nums ${className}`.trim()}>
      {/* The animated digits change every frame: hidden from assistive tech,
          which gets the final value instead. */}
      <motion.span aria-hidden="true">{text}</motion.span>
      <span className="sr-only">{to}</span>
    </span>
  );
}
