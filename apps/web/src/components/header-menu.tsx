"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { t } from "@slide-solution/shared";
import { useLocale } from "@slide-solution/ui";

// Mobile header dropdown (hamburger): shown only on small screens
// (the `md:hidden` wrapper). All header actions (profile, settings, language,
// sign out / sign in...) live inside on mobile; on md+ the headers render them
// inline instead. Closes on outside pointer-down, Escape, or after a click on
// an item (navigation). The page-level action (e.g. "Present") stays OUTSIDE
// this menu, directly on the header.
export function HeaderMenu({ children }: { children: ReactNode }) {
  useLocale();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative md:hidden">
      <button
        type="button"
        aria-label={t("header.menu")}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 w-9 items-center justify-center rounded-control border border-line-strong text-ink transition-colors duration-fast hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          className="h-5 w-5"
          aria-hidden="true"
          focusable="false"
        >
          {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
        </svg>
      </button>
      {open && (
        <div
          role="menu"
          aria-label={t("header.menu")}
          onClick={() => setOpen(false)}
          className="absolute right-0 top-full z-50 mt-2 flex w-56 flex-col gap-1 rounded-card border border-line-strong bg-surface p-2 shadow-raised [&_a]:w-full [&_button]:w-full [&_button]:justify-start"
        >
          {children}
        </div>
      )}
    </div>
  );
}
