"use client";

// Adapted from React Bits "AnimatedList" (reactbits.dev/r/AnimatedList-TS-TW).
// The original is an interactive listbox with selection ring, arrow-key
// navigation and icon defaults; the projector is read-only, so this vendored
// version keeps the springy staggered entrance + layout glide on reorder and
// drops the interaction layer (plain list/listitem semantics, no hugeicons).

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ReactNode } from "react";

type Animation = "pop" | "slide" | "fade" | "none";

export interface AnimatedListProps<T> {
  items: T[];
  getKey: (item: T, index: number) => string | number;
  renderItem: (item: T, index: number) => ReactNode;
  animation?: Animation;
  /** Entrance stagger in seconds between rows. */
  stagger?: number;
  className?: string;
  itemClassName?: string;
}

const HIDDEN: Record<Exclude<Animation, "none">, { opacity: number; y: number; scale: number }> = {
  pop: { opacity: 0, y: 12, scale: 0.8 },
  slide: { opacity: 0, y: 28, scale: 0.98 },
  fade: { opacity: 0, y: 4, scale: 1 },
};

export default function AnimatedList<T>({
  items,
  getKey,
  renderItem,
  animation = "pop",
  stagger = 0.05,
  className = "",
  itemClassName = "",
}: AnimatedListProps<T>) {
  const reduced = useReducedMotion();
  const hidden = animation === "none" || reduced ? false : HIDDEN[animation];

  return (
    <ul className={className} role="list">
      <AnimatePresence initial={!reduced}>
        {items.map((item, index) => (
          <motion.li
            key={getKey(item, index)}
            className={itemClassName}
            layout
            initial={hidden}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{
              delay: hidden ? index * stagger : 0,
              duration: 0.45,
              ease: [0.22, 1, 0.36, 1],
              layout: { duration: 0.5, ease: [0.22, 1, 0.36, 1] },
            }}
          >
            {renderItem(item, index)}
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  );
}
