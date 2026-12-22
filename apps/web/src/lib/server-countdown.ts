import { COUNTDOWN_DURATION_MS } from "@slide-solution/shared";

export interface ServerCountdownTiming {
  phaseEndsAt: number | null;
  serverNow: number | null;
  localAtReceive: number;
}

export function estimateServerRemainingMs(
  timing: ServerCountdownTiming,
  now: number,
): number | null {
  if (timing.phaseEndsAt === null || timing.serverNow === null) return null;
  const elapsed = Math.max(0, now - timing.localAtReceive);
  return timing.phaseEndsAt - timing.serverNow - elapsed;
}

export function countdownWakeDelays(remainingMs: number | null): number[] {
  if (remainingMs === null || remainingMs <= 0) return [];
  const delays: number[] = [];
  if (remainingMs > COUNTDOWN_DURATION_MS) {
    delays.push(remainingMs - COUNTDOWN_DURATION_MS);
  }
  delays.push(remainingMs);
  return delays;
}
