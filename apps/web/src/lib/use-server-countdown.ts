"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { SessionState } from "@slide-solution/shared";
import {
  countdownWakeDelays,
  estimateServerRemainingMs,
  type ServerCountdownTiming,
} from "./server-countdown";

interface TimingState extends ServerCountdownTiming {
  key: string;
}

export interface ServerCountdownReference {
  remainingMs: number | null;
  getRemainingMs: () => number | null;
}

function countdownKey(state: SessionState | null): string {
  return JSON.stringify([
    state?.pin ?? null,
    state?.slideIndex ?? null,
    state?.slide?.id ?? null,
    state?.phase ?? null,
    state?.phaseEndsAt ?? null,
    state?.serverNow ?? null,
  ]);
}

function createTiming(state: SessionState | null, key: string): TimingState {
  return {
    key,
    phaseEndsAt: state?.phaseEndsAt ?? null,
    serverNow: state?.serverNow ?? null,
    localAtReceive: Date.now(),
  };
}

export function useServerCountdownReference(
  state: SessionState | null,
): ServerCountdownReference {
  const key = countdownKey(state);
  const [timing, setTiming] = useState<TimingState>(() => createTiming(state, key));
  const activeTiming = timing.key === key ? timing : null;
  if (!activeTiming) setTiming(createTiming(state, key));
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!activeTiming) return;
    const tick = () => setNow(Date.now());
    tick();
    const interval = setInterval(tick, 250);
    const remainingMs = estimateServerRemainingMs(activeTiming, Date.now());
    const timeouts = countdownWakeDelays(remainingMs).map((delay) => setTimeout(tick, delay));
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") tick();
    };
    window.addEventListener("focus", tick);
    window.addEventListener("pageshow", tick);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearInterval(interval);
      for (const timeout of timeouts) clearTimeout(timeout);
      window.removeEventListener("focus", tick);
      window.removeEventListener("pageshow", tick);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [activeTiming]);

  const getRemainingMs = useCallback(
    () => (activeTiming ? estimateServerRemainingMs(activeTiming, Date.now()) : null),
    [activeTiming],
  );
  const remainingMs = activeTiming ? estimateServerRemainingMs(activeTiming, now) : null;

  return useMemo(() => ({ remainingMs, getRemainingMs }), [remainingMs, getRemainingMs]);
}

export function useServerCountdownMs(state: SessionState | null): number | null {
  return useServerCountdownReference(state).remainingMs;
}

export function useServerCountdown(state: SessionState | null): number | null {
  const remainingMs = useServerCountdownMs(state);
  if (remainingMs === null) return null;
  return Math.max(0, Math.ceil(remainingMs / 1000));
}
