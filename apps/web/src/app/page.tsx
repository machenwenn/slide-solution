import { AnimatedContent, DotGrid } from "@/components/reactbits";
import { GuestHeader } from "@/components/guest-header";
import { HomeDemo } from "@/components/home-demo";
import { HomeHero } from "@/components/home-hero";
import { SiteFooter } from "@/components/site-footer";
import { UserHeader } from "@/components/user-header";

import { getSessionUser } from "@/server/session";

export const dynamic = "force-dynamic";

// Home page: light workspace entry door with two paths — create a
// presentation (host) or join a session (participant, PIN card). Signed-in
// users get the standard UserHeader; anonymous visitors get a compact header
// with language picker, sign in and create account. Translated copy lives in
// client components (GuestHeader, HomeHero) subscribed via useLocale(), so a
// language switch re-renders them without reloading the page.
export default async function HomePage() {
  const user = await getSessionUser();
  return (
    <>
      {user ? <UserHeader /> : <GuestHeader />}
      <main className="relative min-h-screen overflow-hidden bg-canvas text-ink">
        <DotGrid color="rgb(var(--color-primary) / 0.10)" className="opacity-70" />
        {/* Isolated stacking context (z-0): hero content stays below the
            sticky header (z-40) and its open menus. */}
        <div className="relative z-0 mx-auto grid max-w-6xl gap-10 px-4 py-10 sm:px-8 lg:grid-cols-2 lg:items-center lg:py-16">
          <HomeHero
            ctaHref={user ? "/presentations" : "/register"}
            greetingName={user ? (user.displayName ?? "") : null}
          />
          <AnimatedContent distance={24} duration={0.55} delay={0.1} className="lg:justify-self-end">
            <HomeDemo />
          </AnimatedContent>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
