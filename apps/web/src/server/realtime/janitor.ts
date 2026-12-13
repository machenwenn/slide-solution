import { isSessionStale } from "@slide-solution/shared";
import { prisma } from "../db";
import { removeRoom } from "./store";

// In-process reaper for sessions that are never explicitly ended (host closed
// the tab, crash, deploy): without it, open GameSession rows pile up forever,
// block their PIN (partial unique index on open sessions) and are reloaded
// into memory by recoverRooms() on every restart. The DB-level backup cron
// (scripts/cleanup-stale-sessions.sh) mirrors the same budgets.

export const JANITOR_INTERVAL_MS = 5 * 60 * 1000;

/** Marks stale open sessions as ended and drops their in-memory room. */
export async function reapStaleSessions(): Promise<number> {
  const now = Date.now();
  const open = await prisma.gameSession.findMany({
    where: { status: { not: "ended" } },
    select: { id: true, pin: true, status: true, createdAt: true, startedAt: true },
  });
  const stale = open.filter((s) =>
    isSessionStale(
      {
        status: s.status,
        createdAt: s.createdAt.getTime(),
        startedAt: s.startedAt ? s.startedAt.getTime() : null,
      },
      now,
    ),
  );
  for (const s of stale) {
    await prisma.gameSession.update({
      where: { id: s.id },
      data: { status: "ended", phase: "ended", endedAt: new Date(now) },
    });
    removeRoom(s.pin);
  }
  if (stale.length > 0) {
    console.log(`[janitor] reaped ${stale.length} stale session(s)`);
  }
  return stale.length;
}

/** Runs reapStaleSessions() on an interval; unref'd so it never holds the process open. */
export function startSessionJanitor(intervalMs: number = JANITOR_INTERVAL_MS): NodeJS.Timeout {
  const handle = setInterval(() => {
    void reapStaleSessions().catch((err: unknown) => console.error("[janitor] reap failed:", err));
  }, intervalMs);
  handle.unref();
  return handle;
}
