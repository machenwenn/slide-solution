import { ENDED_SESSION_GRACE_MS } from "@slide-solution/shared";

/**
 * Grace window (ms) during which an ended session stays viewable on
 * /host/[pin] and /s/[pin] when no open session exists, and via viewer:hello
 * or player:rejoin.
 * Defaults to ENDED_SESSION_GRACE_MS (10 min); overridable via the
 * ENDED_SESSION_GRACE_MS env var so the smoke test can verify the
 * post-grace 404 without waiting minutes.
 */
export function endedSessionGraceMs(): number {
  const v = Number(process.env.ENDED_SESSION_GRACE_MS);
  return Number.isFinite(v) && v >= 0 ? v : ENDED_SESSION_GRACE_MS;
}
