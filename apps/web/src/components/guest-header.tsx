"use client";

import Link from "next/link";

import { APP_NAME, t } from "@slide-solution/shared";
import { useLocale } from "@slide-solution/ui";
import { HeaderMenu } from "@/components/header-menu";
import { LocaleSwitcher } from "@/components/locale-switcher";

// Header for anonymous visitors on the home page. Client component so the
// sign-in / register labels follow the active locale live. Opaque surface and
// a stacking layer above the page content (z-40) so the open language menu is
// never covered by hero content.
export function GuestHeader() {
  useLocale(); // subscribe: re-render translated labels on locale change
  return (
    <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2 shadow-card">
      <Link href="/" className="text-lg font-bold text-primary">
        {APP_NAME}
      </Link>
      <div className="flex items-center gap-2">
        {/* Desktop (md+): inline actions. */}
        <div className="hidden items-center gap-2 md:flex">
          <LocaleSwitcher />
          <Link
            href="/login"
            className="inline-flex h-9 items-center rounded-control px-3 text-sm font-semibold text-ink-muted transition-colors duration-fast hover:bg-surface-muted hover:text-ink"
          >
            {t("home.sign_in")}
          </Link>
          <Link
            href="/register"
            className="inline-flex h-9 items-center rounded-pill bg-primary px-3 text-sm font-semibold text-white transition-colors duration-fast hover:bg-primary-hover"
          >
            {t("home.register")}
          </Link>
        </div>
        {/* Mobile: sign in / register / language inside the dropdown. */}
        <HeaderMenu>
          <LocaleSwitcher />
          <Link
            href="/login"
            className="flex h-9 items-center rounded-control px-3 text-sm font-semibold text-ink-muted transition-colors duration-fast hover:bg-surface-muted hover:text-ink"
          >
            {t("home.sign_in")}
          </Link>
          <Link
            href="/register"
            className="flex h-9 items-center rounded-pill bg-primary px-3 text-sm font-semibold text-white transition-colors duration-fast hover:bg-primary-hover"
          >
            {t("home.register")}
          </Link>
        </HeaderMenu>
      </div>
    </header>
  );
}
