"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { t } from "@slide-solution/shared";
import { IconButton, useLocale } from "@slide-solution/ui";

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
      <IconButton
        size="sm"
        label={t("header.menu")}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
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
      </IconButton>
      {open && (
        <div
          role="menu"
          aria-label={t("header.menu")}
          onClick={() => setOpen(false)}
          className="absolute right-0 top-full z-50 mt-2 flex w-56 flex-col gap-2 rounded-card border border-line bg-surface p-2 shadow-raised"
        >
          {children}
        </div>
      )}
    </div>
  );
}
