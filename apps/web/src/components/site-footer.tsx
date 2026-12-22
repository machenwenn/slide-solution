"use client";

import Link from "next/link";

import { APP_NAME, t } from "@slide-solution/shared";
import { useLocale } from "@slide-solution/ui";

// Site footer with the documentation link. Rendered only on the public /
// account pages (home, login, register, profile, settings, presentations
// list, documentation) — never in the deck editor, the host console, the
// projector or the player (spec lot 9).
export function SiteFooter() {
  useLocale(); // subscribe: re-render the translated label on locale change
  return (
    <footer data-testid="site-footer" className="border-t border-line bg-surface px-4 py-4">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 text-sm text-ink-muted">
        <span className="font-semibold text-ink">{APP_NAME}</span>
        <Link
          href="/documentation"
          className="underline underline-offset-2 transition-colors duration-fast hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {t("footer.documentation")}
        </Link>
      </div>
    </footer>
  );
}
