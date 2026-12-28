"use client";

import Link from "next/link";

import { t } from "@slide-solution/shared";
import { buttonClassName, useLocale } from "@slide-solution/ui";

// Header link to the profile page; client component so the label follows the
// active locale live (same pattern as SettingsLink).
export function ProfileLink() {
  useLocale();
  return (
    <Link
      href="/profile"
      className={buttonClassName({ variant: "ghost", size: "sm" })}
    >
      {t("home.profile")}
    </Link>
  );
}
