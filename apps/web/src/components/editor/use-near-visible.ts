"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

// One shared IntersectionObserver for every thumbnail card: expensive
// graphic rendering and media resolution are deferred until a card is
// visible or near-visible, without one scroll listener or observer per
// card. Offscreen cards keep their measurable shell; only the inner
// renderer waits.

const callbacks = new Map<Element, (visible: boolean) => void>();
let observer: IntersectionObserver | null = null;

function sharedObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") return null;
  if (!observer) {
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          callbacks.get(entry.target)?.(entry.isIntersecting);
        }
      },
      { rootMargin: "240px 0px" },
    );
  }
  return observer;
}

export function useNearVisible<T extends HTMLElement>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const io = sharedObserver();
    if (!io) {
      setNear(true);
      return;
    }
    callbacks.set(element, setNear);
    io.observe(element);
    return () => {
      callbacks.delete(element);
      io.unobserve(element);
    };
  }, []);
  return [ref, near];
}
