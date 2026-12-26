import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { t } from "@slide-solution/shared";
import { UserHeader } from "@/components/user-header";

import {
  findOwnedSessionPageView,
  findOwnedSessionPageViewById,
  findSessionPageView,
  findSessionPageViewById,
} from "@/server/active-session";
import { getSessionUser } from "@/server/session";

import HostClient from "./host-client";

// Server wrapper: an unknown PIN is a real 404 on GET (not a 200 shell
// hanging on "connecting"); a session that ended stays viewable (thank-you
// screen) only within ENDED_SESSION_GRACE_MS, then 404s too. The page is
// also the auth boundary for the host console: anonymous visitors are sent
// to /login (with ?next= back here), and a logged-in non-owner gets the same
// 404 as an unknown PIN so the page cannot be used to enumerate valid PINs.
// The socket host:hello auth check stays as defense in depth.
export const dynamic = "force-dynamic";

export default async function HostPage({
  params,
  searchParams,
}: {
  params: Promise<{ pin: string }>;
  searchParams: Promise<{ sessionId?: string }>;
}) {
  const { pin } = await params;
  const { sessionId } = await searchParams;
  const hasSessionId = sessionId !== undefined;
  const session = hasSessionId
    ? await findSessionPageViewById(sessionId)
    : await findSessionPageView(pin);
  if (!session) notFound();
  const user = await getSessionUser();
  const hostPath = `/host/${pin}${hasSessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ""}`;
  if (!user) redirect(`/login?next=${encodeURIComponent(hostPath)}`);
  const owned = hasSessionId
    ? await findOwnedSessionPageViewById(sessionId, user.id)
    : await findOwnedSessionPageView(pin, user.id);
  if (!owned || owned.id !== session.id) notFound();
  return (
    <>
      <UserHeader leading={<BackToPresentationsButton />} />
      <HostClient pin={session.pin} sessionId={session.id} />
    </>
  );
}

// Header back link to the presentations list (spec lot 9): a plain link, it
// never ends the session — the room keeps running server-side. The header's
// ProfileLink (added in lot 9b) covers the profile shortcut.
function BackToPresentationsButton() {
  return (
    <Link
      href="/presentations"
      aria-label={t("decks.back")}
      title={t("decks.back")}
      className="flex items-center rounded-control border border-line-strong px-2 py-1 text-ink transition-colors duration-fast hover:bg-surface-muted"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-4 w-4"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M19 12H5m6-7-7 7 7 7" />
      </svg>
    </Link>
  );
}
