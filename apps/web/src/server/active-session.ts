import { isEndedSessionViewable, type SessionStatus } from "@slide-solution/shared";

import { prisma } from "./db";
import { endedSessionGraceMs } from "./ended-grace";

/**
 * Session lookup for the /host/[pin] and /s/[pin] server pages.
 *
 * - Unknown or malformed PIN -> null (the pages answer 404).
 * - An open session is resolved explicitly before any ended-session fallback.
 * - Without an open session, an ended session stays viewable only within
 *   ENDED_SESSION_GRACE_MS of endedAt, then it 404s like an unknown PIN.
 * - PINs are unique only among OPEN sessions (partial unique index).
 */
export async function findSessionPageView(pin: string, requiredHostId?: string) {
  if (!/^\d{6}$/.test(pin)) return null;
  const select = { id: true, hostId: true, pin: true, status: true, endedAt: true } as const;
  const openSession = await prisma.gameSession.findFirst({
    where: { pin, status: { not: "ended" } },
    orderBy: { createdAt: "desc" },
    select,
  });
  const session = openSession ?? await prisma.gameSession.findFirst({
    where: { pin, status: "ended" },
    orderBy: { endedAt: "desc" },
    select,
  });
  // Resolve the current PIN before checking ownership, even during the grace period.
  if (!session || (requiredHostId !== undefined && session.hostId !== requiredHostId)) return null;
  if (
    session.status === ("ended" as SessionStatus) &&
    !isEndedSessionViewable(session.endedAt?.getTime() ?? null, Date.now(), endedSessionGraceMs())
  ) {
    return null;
  }
  const { id, status, endedAt } = session;
  return { id, pin, status, endedAt };
}

/**
 * Same lookup, restricted to sessions launched by userId (GameSession.hostId).
 * Used by /host/[pin] so a logged-in non-owner gets the same 404 as an
 * unknown PIN (no session-existence leak).
 */
export function findOwnedSessionPageView(pin: string, userId: string) {
  return findSessionPageView(pin, userId);
}
