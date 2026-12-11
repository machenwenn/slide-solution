import { isEndedSessionViewable, type SessionStatus } from "@slide-solution/shared";

import { prisma } from "./db";
import { endedSessionGraceMs } from "./ended-grace";

/**
 * Session lookup for the /host/[pin] and /s/[pin] server pages.
 *
 * - Unknown or malformed PIN -> null (the pages answer 404).
 * - The most recent session with this PIN decides: while open, the page
 *   renders; once ended, it stays viewable (thank-you screen) only within
 *   ENDED_SESSION_GRACE_MS of endedAt, then it 404s like an unknown PIN.
 * - PINs are unique only among OPEN sessions (partial unique index), and an
 *   open session is always the most recent one for its PIN.
 */
export async function findSessionPageView(pin: string) {
  if (!/^\d{6}$/.test(pin)) return null;
  const session = await prisma.gameSession.findFirst({
    where: { pin },
    orderBy: { id: "desc" },
    select: { id: true, pin: true, status: true, endedAt: true },
  });
  if (!session) return null;
  if (
    session.status === ("ended" as SessionStatus) &&
    !isEndedSessionViewable(session.endedAt?.getTime() ?? null, Date.now(), endedSessionGraceMs())
  ) {
    return null;
  }
  return session;
}

/**
 * Same lookup, restricted to sessions whose deck is owned by userId.
 * Used by /host/[pin] so a logged-in non-owner gets the same 404 as an
 * unknown PIN (no session-existence leak).
 */
export async function findOwnedSessionPageView(pin: string, userId: string) {
  if (!/^\d{6}$/.test(pin)) return null;
  const session = await prisma.gameSession.findFirst({
    where: { pin, deck: { ownerId: userId } },
    orderBy: { id: "desc" },
    select: { id: true, pin: true, status: true, endedAt: true },
  });
  if (!session) return null;
  if (
    session.status === ("ended" as SessionStatus) &&
    !isEndedSessionViewable(session.endedAt?.getTime() ?? null, Date.now(), endedSessionGraceMs())
  ) {
    return null;
  }
  return session;
}
