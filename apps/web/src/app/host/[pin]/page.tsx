import { notFound, redirect } from "next/navigation";

import { UserHeader } from "@/components/user-header";

import { findOwnedSessionPageView, findSessionPageView } from "@/server/active-session";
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
}: {
  params: Promise<{ pin: string }>;
}) {
  const { pin } = await params;
  const session = await findSessionPageView(pin);
  if (!session) notFound();
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/host/${pin}`)}`);
  const owned = await findOwnedSessionPageView(pin, user.id);
  if (!owned) notFound();
  return (
    <>
      <UserHeader />
      <HostClient pin={pin} />
    </>
  );
}
