"use client";

// Adapted from React Bits "AnimatedContent" (reactbits.dev/r/AnimatedContent-TS-TW),
// mount-trigger variant. The original drives GSAP + ScrollTrigger for scroll
// reveals; the projector swaps whole phases instead of scrolling, so this
// vendored version reveals on mount with motion. Key the component by phase
// (or slide id) to replay the transition on every change.

import { motion, useReducedMotion } from "motion/react";
import type { CSSProperties, ReactNode } from "react";

export interface AnimatedContentProps {
  children?: ReactNode;
  /** Entrance travel distance in px. */
  distance?: number;
  duration?: number;
  delay?: number;
  className?: string;
  style?: CSSProperties;
}

export default function AnimatedContent({
  children,
  distance = 24,
  duration = 0.5,
  delay = 0,
  className = "",
  style,
}: AnimatedContentProps) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      className={className}
      style={style}
      initial={reduced ? false : { opacity: 0, y: distance }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}
