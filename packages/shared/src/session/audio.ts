import type { SessionPhase } from "./session";
import { getReadingSlideDefinition } from "../slides";

// Session background music, played on the projector only. The audio files are
// self-hosted under apps/web/public/audio (own origin, GFW compliance) and are
// served at these URLs. When media moves to object storage later, only these
// URLs change — the phase mapping below stays the single source of truth.

export const SESSION_AUDIO = {
  lobby: "/audio/lobby.wav",
  slide: "/audio/slide.wav",
  countdown: "/audio/countdown-5s.wav",
  reveal: "/audio/reveal.wav",
  leaderboard: "/audio/leaderboard.wav",
} as const;

export type SessionAudioTrack = keyof typeof SESSION_AUDIO;

export const COUNTDOWN_DURATION_MS = 5000;

export interface MusicForPhase {
  url: string;
  /** Loops (lobby/slide/leaderboard) vs one-shot jingle (reveal). */
  loop: boolean;
  offsetSeconds?: number;
}

/**
 * Pure mapping from the server-authoritative session state to the track the
 * projector should play. Clients never decide when music plays; they only
 * render this mapping from the broadcast phase and current slide.
 * A leaderboard slide shown mid-deck (phase "show") displays the ranking, so
 * it gets the victory track just like the final "leaderboard" phase.
 * Locked, ended, and slides without an answer interaction are silent.
 */
export function musicForPhase(
  phase: SessionPhase,
  slideType: string | null = null,
  remainingMs: number | null = null,
): MusicForPhase | null {
  if (phase === "locked" || phase === "ended") return null;
  if (slideType === "leaderboard" && phase === "show") {
    return { url: SESSION_AUDIO.leaderboard, loop: true };
  }
  switch (phase) {
    case "lobby":
      return { url: SESSION_AUDIO.lobby, loop: true };
    case "show": {
      if (!slideType) return null;
      const definition = getReadingSlideDefinition(slideType);
      if (!definition || definition.answerPolicy === "none" || remainingMs === null) {
        return null;
      }
      if (remainingMs > COUNTDOWN_DURATION_MS) {
        return { url: SESSION_AUDIO.slide, loop: true };
      }
      if (remainingMs > 0) {
        return {
          url: SESSION_AUDIO.countdown,
          loop: false,
          offsetSeconds: (COUNTDOWN_DURATION_MS - remainingMs) / 1000,
        };
      }
      return null;
    }
    case "reveal":
      return { url: SESSION_AUDIO.reveal, loop: false };
    case "leaderboard":
      return { url: SESSION_AUDIO.leaderboard, loop: true };
  }
}
