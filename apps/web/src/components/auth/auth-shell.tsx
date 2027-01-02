import Link from "next/link";

import type { ReactNode } from "react";

import { APP_NAME, t } from "@slide-solution/shared";

import { LocaleSwitcher } from "@/components/locale-switcher";
import { SiteFooter } from "@/components/site-footer";

// Shared two-column layout for /login and /register: a decorative
// game-universe panel on the left (desktop only, aria-hidden), the form on
// the right; on mobile only the form with a compact brand header.
export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    // The footer sits after the min-h-screen main, i.e. below the fold: the
    // login/register viewport screenshots (visual regression spec) stay
    // unchanged, same as the home page.
    <>
    <main className="flex min-h-screen bg-canvas text-ink">
      <aside
        className="relative hidden w-1/2 flex-col justify-between overflow-hidden bg-primary p-10 text-on-primary lg:flex"
        aria-hidden="true"
      >
        <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-on-primary/10" />
        <div className="pointer-events-none absolute -bottom-20 -left-10 h-56 w-56 rounded-full bg-on-primary/10" />
        <div className="relative">
          <p className="text-2xl font-bold">{APP_NAME}</p>
          <p className="mt-2 max-w-sm text-on-primary/80">{t("home.hero_subtitle")}</p>
        </div>
        <div className="relative flex items-end justify-between gap-4">
          <div className="rounded-card bg-on-primary/10 p-6 backdrop-blur">
            <p className="font-mono text-3xl font-bold tracking-widest">123456</p>
            <p className="mt-2 text-sm text-on-primary/70">{t("play.pin_placeholder")}</p>
          </div>
          <div className="flex gap-2 text-3xl">
            <span role="img" aria-hidden="true">👍</span>
            <span role="img" aria-hidden="true">❤️</span>
            <span role="img" aria-hidden="true">😂</span>
          </div>
        </div>
      </aside>
      <section className="flex flex-1 flex-col items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-sm">
          <div className="mb-6 flex items-center justify-between gap-3">
            <Link href="/" className="text-lg font-bold text-primary">
              {APP_NAME}
            </Link>
            <LocaleSwitcher />
          </div>
          <h1 className="text-2xl font-bold">{title}</h1>
          <div className="mt-4">{children}</div>
        </div>
      </section>
    </main>
    <SiteFooter />
    </>
  );
}
