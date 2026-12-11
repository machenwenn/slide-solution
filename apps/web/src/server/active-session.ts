import { prisma } from "./db";

/**
 * Active (non-ended) session for a 6-digit PIN, or null. PINs are unique only
 * among open sessions (partial unique index), so scope status explicitly.
 * Used by the /host/[pin] and /s/[pin] server pages to return a real 404 for
 * unknown or ended sessions instead of a 200 shell that hangs on "connecting".
 */
export async function findActiveSessionByPin(pin: string) {
  if (!/^\d{6}$/.test(pin)) return null;
  return prisma.gameSession.findFirst({
    where: { pin, status: { not: "ended" } },
    select: { id: true, pin: true, status: true },
  });
}

/**
 * Same lookup, restricted to sessions whose deck is owned by userId.
 * Used by /host/[pin] so a logged-in non-owner gets the same 404 as an
 * unknown PIN (no session-existence leak).
 */
export async function findOwnedActiveSessionByPin(pin: string, userId: string) {
  if (!/^\d{6}$/.test(pin)) return null;
  return prisma.gameSession.findFirst({
    where: { pin, status: { not: "ended" }, deck: { ownerId: userId } },
    select: { id: true, pin: true, status: true },
  });
}
