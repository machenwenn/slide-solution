"use client";

import Link from "next/link";

import { t } from "@slide-solution/shared";
import { useLocale } from "@slide-solution/ui";

// Header/profile link to the settings page; client component so the label
// follows the active locale live.
export function SettingsLink() {
  useLocale();
  return (
    <Link
      href="/settings"
      className="inline-flex h-9 items-center rounded-control px-3 text-sm font-semibold text-ink-muted transition-colors duration-fast hover:bg-surface-muted hover:text-ink"
    >
      {t("settings.title")}
    </Link>
  );
}
