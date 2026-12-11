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
