"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_LOCALE,
  LOCALES,
  currentLocale,
  setLocale,
  type Locale,
} from "@slide-solution/shared";

// Display names per locale; adding a locale file requires adding its label
// here (compile-enforced by Record<Locale, string>).
const LABELS: Record<Locale, string> = {
  en: "English",
  "zh-CN": "中文（简体）",
};

/** Language picker: persists the choice in localStorage and reloads so every screen re-renders in the new locale. */
export function LocaleSwitcher() {
  const [locale, setLocaleState] = useState<Locale>(DEFAULT_LOCALE);

  useEffect(() => {
    setLocaleState(currentLocale());
  }, []);

  return (
    <select
      aria-label="Language / 语言"
      value={locale}
      onChange={(e) => {
        const next = e.target.value as Locale;
        setLocale(next);
        setLocaleState(next);
        window.location.reload();
      }}
      className="rounded border bg-gray-900 px-2 py-1 text-sm"
    >
      {LOCALES.map((l) => (
        <option key={l} value={l}>
          {LABELS[l] ?? l}
        </option>
      ))}
    </select>
  );
}
