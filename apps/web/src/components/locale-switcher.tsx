"use client";

import { LOCALES, setActiveLocale, setLocale, t, type Locale } from "@slide-solution/shared";
import { useLocale } from "@slide-solution/ui";

// Display names per locale; adding a locale file requires adding its label
// here (compile-enforced by Record<Locale, string>).
const LABELS: Record<Locale, string> = {
  en: "English",
  "zh-CN": "中文（简体）",
};

/** Language picker: persists the choice and switches locale live (no reload). */
export function LocaleSwitcher() {
  const locale = useLocale();

  return (
    <select
      aria-label={t("app.language")}
      value={locale}
      onChange={(e) => {
        const next = e.target.value as Locale;
        setLocale(next); // persist for next visits
        setActiveLocale(next); // switch every subscribed screen immediately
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
