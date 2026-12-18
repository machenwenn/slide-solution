import { LocaleSwitcher } from "@/components/locale-switcher";
import { LogoutButton } from "@/components/logout-button";
import { getSessionUser } from "@/server/session";

// Header for authenticated user pages (decks, host console): language picker,
// then the user's name (currently the email), then sign out — right-aligned.
// Renders nothing when there is no session (public pages keep their own
// floating locale switcher).
export async function UserHeader() {
  const user = await getSessionUser();
  if (!user) return null;
  return (
    <header className="flex items-center justify-end gap-3 border-b border-gray-800 bg-gray-900/60 px-4 py-2">
      <LocaleSwitcher />
      <span className="truncate text-sm text-gray-300" title={user.email}>
        {user.email}
      </span>
      <LogoutButton />
    </header>
  );
}
