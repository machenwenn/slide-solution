"use client";

import { useEffect, useRef, useState } from "react";

import { musicForPhase, type SessionPhase } from "@slide-solution/shared";
import { SessionAudioController } from "@/lib/session-audio-controller";

export function SessionMusic({
  phase,
  slideType,
  occurrenceKey,
}: {
  phase: SessionPhase;
  slideType: string | null;
  occurrenceKey: string;
}) {
  const controllerRef = useRef<SessionAudioController | null>(null);
  const [blocked, setBlocked] = useState(false);
  const track = musicForPhase(phase, slideType);
  const trackUrl = track?.url ?? null;
  const trackLoop = track?.loop ?? false;

  useEffect(() => {
    const controller = new SessionAudioController((url) => {
      const audio = new Audio(url);
      audio.preload = "auto";
      return audio;
    }, setBlocked);
    controllerRef.current = controller;
    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    controllerRef.current?.update(
      occurrenceKey,
      trackUrl === null ? null : { url: trackUrl, loop: trackLoop },
    );
  }, [occurrenceKey, trackUrl, trackLoop]);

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
