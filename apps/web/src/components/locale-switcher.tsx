"use client";

import { useEffect, useRef, useState } from "react";
import { LOCALES, setActiveLocale, setLocale, t, type Locale } from "@slide-solution/shared";
import { useLocale } from "@slide-solution/ui";

// Display names per locale; adding a locale file requires adding its label
// here (compile-enforced by Record<Locale, string>).
const LABELS: Record<Locale, string> = {
  en: "English",
  fr: "Français",
  de: "Deutsch",
  "zh-CN": "中文（简体）",
};

function GlobeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      className="h-4 w-4"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3c2.5 2.6 3.8 5.7 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z" />
    </svg>
  );
}

/** Language picker: globe button that opens a dropdown; the choice persists and
 *  switches locale live (no reload). */
export function LocaleSwitcher() {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus(); // restore focus to the trigger
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const choose = (next: Locale) => {
    setLocale(next); // persist for next visits
    setActiveLocale(next); // switch every subscribed screen immediately
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label={t("app.language")}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-1.5 rounded-control border border-line-strong bg-surface px-2 py-1 text-sm text-ink transition-colors duration-fast hover:bg-surface-muted"
      >
        <GlobeIcon />
        <span>{LABELS[locale] ?? locale}</span>
      </button>
      {open && (
        <ul role="listbox" aria-label={t("app.language")} className="absolute right-0 z-20 mt-1 w-40 rounded-control border border-line bg-surface py-1 text-sm shadow-raised">
          {LOCALES.map((l) => (
            <li key={l} role="option" aria-selected={l === locale}>
              <button
                type="button"
                onClick={() => choose(l)}
                aria-current={l === locale}
                className={`block w-full px-3 py-1.5 text-left text-ink transition-colors duration-fast hover:bg-surface-muted ${
                  l === locale ? "font-semibold text-primary" : ""
                }`}
              >
                {LABELS[l] ?? l}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
