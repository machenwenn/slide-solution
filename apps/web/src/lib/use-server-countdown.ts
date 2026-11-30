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
  const [remaining, setRemaining] = useState<number | null>(null);

  const phaseEndsAt = state?.phaseEndsAt ?? null;
  const serverNow = state?.serverNow ?? null;

  useEffect(() => {
    if (phaseEndsAt === null || serverNow === null) {
      setRemaining(null);
      return;
    }
    const localAtReceive = Date.now();
    const tick = () => {
      const serverElapsed = Date.now() - localAtReceive;
      setRemaining(
        Math.max(0, Math.ceil((phaseEndsAt - serverNow - serverElapsed) / 1000)),
      );
    };
    tick();
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [phaseEndsAt, serverNow]);

  return remaining;
}
