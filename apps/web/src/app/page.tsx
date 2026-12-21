import Link from "next/link";

import { APP_NAME, t } from "@slide-solution/shared";

import { AnimatedContent, DotGrid } from "@/components/reactbits";
import { HomeDemo } from "@/components/home-demo";
import { HomeJoinCard } from "@/components/home-join-card";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { UserHeader } from "@/components/user-header";

import { getSessionUser } from "@/server/session";

export const dynamic = "force-dynamic";

// Home page (spec §4): light workspace entry door with two paths — create a
// presentation (host) or join a session (participant, PIN card). Signed-in
// users get the standard UserHeader; anonymous visitors get a compact header
// with language picker, sign in and create account.

const CTA_PRIMARY =
  "inline-flex h-[52px] items-center justify-center gap-2 rounded-pill bg-primary px-6 text-base font-semibold text-white shadow-card transition-colors duration-fast hover:bg-primary-hover active:bg-primary-active focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
const CTA_OUTLINE =
  "inline-flex h-[52px] items-center justify-center gap-2 rounded-pill border border-primary bg-transparent px-6 text-base font-semibold text-primary transition-colors duration-fast hover:bg-primary-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

export default async function HomePage() {
  const user = await getSessionUser();
  return (
    <>
      {user ? (
        <UserHeader />
      ) : (
        <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-surface/90 px-4 py-2 shadow-card backdrop-blur">
          <Link href="/" className="text-lg font-bold text-primary">
            {APP_NAME}
          </Link>
          <div className="flex items-center gap-2">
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
        </header>
      )}
      <main className="relative min-h-screen overflow-hidden bg-canvas text-ink">
        <DotGrid color="rgb(66 85 255 / 0.10)" className="opacity-70" />
        <div className="relative z-10 mx-auto grid max-w-6xl gap-10 px-4 py-10 sm:px-8 lg:grid-cols-2 lg:items-center lg:py-16">
          <section>
            <h1 className="text-4xl font-bold leading-tight sm:text-5xl">
              {t("home.hero_title")}{" "}
              <span className="text-gradient">{t("home.hero_title_accent")}</span>
            </h1>
            <p className="mt-4 max-w-lg text-lg text-ink-muted">{t("home.hero_subtitle")}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href={user ? "/decks" : "/register"} className={CTA_PRIMARY}>
                {t("home.cta_create")}
              </Link>
              <Link href="/play" className={CTA_OUTLINE}>
                {t("home.cta_join")}
              </Link>
            </div>
            <AnimatedContent className="mt-8" distance={16} duration={0.5} delay={0.15}>
              <HomeJoinCard />
            </AnimatedContent>
          </section>
          <AnimatedContent distance={24} duration={0.55} delay={0.1} className="lg:justify-self-end">
            <HomeDemo />
          </AnimatedContent>
        </div>
      </main>
    </>
  );
}
