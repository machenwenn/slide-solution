"use client";

import Link from "next/link";

import { t } from "@slide-solution/shared";
import { useLocale } from "@slide-solution/ui";

// Header link to the profile page; client component so the label follows the
// active locale live (same pattern as SettingsLink).
export function ProfileLink() {
  useLocale();
  return (
    <Link
      href="/profile"
      className="inline-flex h-9 items-center rounded-control px-3 text-sm font-semibold text-ink-muted transition-colors duration-fast hover:bg-surface-muted hover:text-ink"
    >
      {t("home.profile")}
    </Link>
  );
}
