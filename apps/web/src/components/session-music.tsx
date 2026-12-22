"use client";

import { useEffect, useRef, useState } from "react";

import { musicForPhase, SESSION_AUDIO, type SessionPhase } from "@slide-solution/shared";
import { SessionAudioController } from "@/lib/session-audio-controller";

export function SessionMusic({
  phase,
  slideType,
  occurrenceKey,
  remainingMs,
  getRemainingMs,
  enabled,
}: {
  phase: SessionPhase;
  slideType: string | null;
  occurrenceKey: string;
  remainingMs: number | null;
  getRemainingMs: () => number | null;
  enabled: boolean;
}) {
  const controllerRef = useRef<SessionAudioController | null>(null);
  const [blocked, setBlocked] = useState(false);
  const track = enabled ? musicForPhase(phase, slideType, remainingMs) : null;
  const trackUrl = track?.url ?? null;
  const trackLoop = track?.loop ?? false;
  const trackOffset = track?.offsetSeconds;

  useEffect(() => {
    const controller = new SessionAudioController((url) => {
      const audio = new Audio(url);
      audio.preload = "auto";
      return audio;
    }, setBlocked, SESSION_AUDIO.countdown);
    controllerRef.current = controller;
    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.update(
      occurrenceKey,
      trackUrl === null
        ? null
        : { url: trackUrl, loop: trackLoop, offsetSeconds: trackOffset },
      getRemainingMs,
    );
  }, [occurrenceKey, trackUrl, trackLoop, trackOffset, getRemainingMs, enabled]);

  useEffect(() => {
    if (!blocked) return;
    const unlock = () => controllerRef.current?.retry();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [blocked]);

  return null;
}
