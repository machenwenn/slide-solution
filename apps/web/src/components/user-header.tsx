import type { ReactNode } from "react";

import { LocaleSwitcher } from "@/components/locale-switcher";
import { LogoutButton } from "@/components/logout-button";
import { getSessionUser } from "@/server/session";

// Header for authenticated user pages (home, decks, deck editor, host
// console, profile). Right-aligned cluster: page actions, language picker,
// user name (currently the email), sign out. `leading` renders on the left
// (e.g. a back arrow on the deck editor). Renders nothing when there is no
// session (public pages keep their own floating locale switcher).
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
    <header className="flex items-center justify-between gap-3 border-b border-gray-800 bg-gray-900/60 px-4 py-2">
      <div className="flex min-w-0 items-center gap-3">{leading}</div>
      <div className="flex items-center gap-3">
        {actions}
        <LocaleSwitcher />
        <span className="truncate text-sm text-gray-300" title={user.email}>
          {user.email}
        </span>
        <LogoutButton />
      </div>
    </header>
  );
}
