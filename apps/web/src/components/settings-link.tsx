"use client";

import Link from "next/link";

import { t } from "@slide-solution/shared";
import { buttonClassName, useLocale } from "@slide-solution/ui";

// Header/profile link to the settings page; client component so the label
// follows the active locale live.
export function SettingsLink() {
  useLocale();
  return (
    <Link
      href="/settings"
      className={buttonClassName({ variant: "ghost", size: "sm" })}
    >
      {t("settings.title")}
    </Link>
  );
}
