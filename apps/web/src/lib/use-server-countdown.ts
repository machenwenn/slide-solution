"use client";

import { useEffect, useState } from "react";
import type { SessionState } from "@slide-solution/shared";

/**
 * Countdown derived from server-broadcast timestamps (state.serverNow /
 * state.phaseEndsAt), never from a client-side timer start (ADR 0004).
 * Re-renders every 250 ms while a phase has an end time.
 */
export function useServerCountdown(
  state: SessionState | null,
): number | null {
  const remainingMs = useServerCountdownMs(state);
  if (remainingMs === null) return null;
  return Math.max(0, Math.ceil(remainingMs / 1000));
}

/**
 * Same countdown in milliseconds (float), for continuously degressive UI like
 * the projector time bar — re-renders every 250 ms while a phase has an end.
 */
export function useServerCountdownMs(
  state: SessionState | null,
): number | null {
  const [remainingMs, setRemainingMs] = useState<number | null>(null);

  const phaseEndsAt = state?.phaseEndsAt ?? null;
  const serverNow = state?.serverNow ?? null;

  useEffect(() => {
    if (phaseEndsAt === null || serverNow === null) {
      setRemainingMs(null);
      return;
    }
    const localAtReceive = Date.now();
    const tick = () => {
      const serverElapsed = Date.now() - localAtReceive;
      setRemainingMs(Math.max(0, phaseEndsAt - serverNow - serverElapsed));
    };
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [phaseEndsAt, serverNow]);

  return remainingMs;
}
