"use client";

import { useEffect, useRef } from "react";

import { musicForPhase, type SessionPhase } from "@slide-solution/shared";

// Projector-only session background music. Which track plays is derived purely
// from the server-broadcast phase via musicForPhase (shared contract); this
// component only renders and plays it — no client-side timing or decisions.
// Playback starts automatically as soon as the projector is displayed; if the
// browser's autoplay policy blocks the initial play(), it retries on the
// first interaction — still automatic, there is no host-side toggle.
export function SessionMusic({
  phase,
  slideType,
}: {
  phase: SessionPhase;
  slideType: string | null;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const track = musicForPhase(phase, slideType);
  const trackUrl = track?.url ?? null;
  const trackLoop = track?.loop ?? false;

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (trackUrl === null) {
      el.pause();
      el.removeAttribute("src");
      el.load();
      return;
    }
    if (!el.src.endsWith(trackUrl)) {
      el.src = trackUrl;
    }
    el.loop = trackLoop;
    const play = () => {
      void el.play().catch(() => {});
    };
    play();
    const unlock = () => play();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [trackUrl, trackLoop]);

  return <audio ref={audioRef} preload="auto" className="hidden" />;
}
