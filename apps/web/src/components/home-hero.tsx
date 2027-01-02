"use client";

import Link from "next/link";

import { t } from "@slide-solution/shared";
import { buttonClassName, useLocale } from "@slide-solution/ui";
import { AnimatedContent } from "@/components/reactbits";
import { HomeJoinCard } from "@/components/home-join-card";

// Home hero copy as a client component subscribed to the active locale: the
// texts re-render immediately when the LocaleSwitcher changes language (the
// page itself is a server component and must not call t() for these).

const CTA_PRIMARY = buttonClassName({ variant: "primary", size: "lg" });
const CTA_OUTLINE = buttonClassName({ variant: "outline", size: "lg" });

export function HomeHero({
  ctaHref,
  greetingName,
}: {
  ctaHref: string;
  /** null = anonymous visitor (no greeting, no profile link); "" = signed in
   *  without a display name (generic greeting). */
  greetingName: string | null;
}) {
  useLocale(); // subscribe: re-render translated strings on locale change
  const signedIn = greetingName !== null;
  return (
    <section>
      {signedIn && (
        <p className="mb-3 text-lg font-semibold text-primary">
          {greetingName
            ? t("home.greeting_named", { name: greetingName })
            : t("home.greeting")}
        </p>
      )}
      <h1 className="text-4xl font-bold leading-tight sm:text-5xl">
        {t("home.hero_title")}{" "}
        <span className="text-gradient">{t("home.hero_title_accent")}</span>
      </h1>
      <p className="mt-4 max-w-lg text-lg text-ink-muted">{t("home.hero_subtitle")}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Link href={ctaHref} className={CTA_PRIMARY}>
          {t("home.cta_create")}
        </Link>
        {signedIn && (
          <Link href="/profile" className={CTA_OUTLINE}>
            {t("home.profile")}
          </Link>
        )}
        <Link href="/play" className={CTA_OUTLINE}>
          {t("home.cta_join")}
        </Link>
      </div>
      <AnimatedContent className="mt-8" distance={16} duration={0.5} delay={0.15}>
        <HomeJoinCard />
      </AnimatedContent>
    </section>
  );
}
