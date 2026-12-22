import type { ReactNode } from "react";
import Link from "next/link";

import { APP_NAME } from "@slide-solution/shared";
import { HeaderMenu } from "@/components/header-menu";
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
        {/* Page-level action (e.g. "Present" on the editor) always stays on
            the header, outside the mobile dropdown. */}
        {actions}
        {/* Desktop (md+): all account actions inline. */}
        <div className="hidden items-center gap-3 md:flex">
          <ProfileLink />
          <SettingsLink />
          <LocaleSwitcher />
          <span className="hidden max-w-40 truncate text-sm text-ink-muted lg:inline" title={user.email}>
            {user.email}
          </span>
          <LogoutButton />
        </div>
        {/* Mobile: everything account-related goes into the dropdown. */}
        <HeaderMenu>
          <p className="truncate px-3 py-1 text-xs text-ink-muted" title={user.email}>
            {user.email}
          </p>
          <ProfileLink />
          <SettingsLink />
          <LocaleSwitcher />
          <LogoutButton />
        </HeaderMenu>
      </div>
    </header>
  );
}
