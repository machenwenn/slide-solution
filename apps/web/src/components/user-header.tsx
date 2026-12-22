import type { ReactNode } from "react";
import Link from "next/link";

import { APP_NAME } from "@slide-solution/shared";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { LogoutButton } from "@/components/logout-button";
import { ProfileLink } from "@/components/profile-link";
import { SettingsLink } from "@/components/settings-link";
import { getSessionUser } from "@/server/session";

// Header for authenticated user pages (home, decks, deck editor, host
// console, profile). Light workspace theme (DESIGN.md): brand link left,
// then optional `leading` slot (e.g. a back arrow on the deck editor);
// right-aligned cluster: page actions, language picker, user email, sign out.
// Renders nothing when there is no session (public pages keep their own
// floating locale switcher).
export async function UserHeader({
  leading,
  actions,
}: {
  leading?: ReactNode;
  actions?: ReactNode;
}) {
  const user = await getSessionUser();
  if (!user) return null;
  return (
    <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2 shadow-card">
      <div className="flex min-w-0 items-center gap-3">
        <Link href="/" className="text-lg font-bold text-primary">
          {APP_NAME}
        </Link>
        {leading}
      </div>
      <div className="flex items-center gap-3">
        {actions}
        <ProfileLink />
        <SettingsLink />
        <LocaleSwitcher />
        <span className="hidden truncate text-sm text-ink-muted sm:inline" title={user.email}>
          {user.email}
        </span>
        <LogoutButton />
      </div>
    </header>
  );
}
