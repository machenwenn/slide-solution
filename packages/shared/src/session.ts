import type { QuizSlideData, SlideData } from "./slides";

// Session state shapes exchanged over Socket.IO. The server is the only
// writer (ADR 0004); clients render these snapshots and emit intents.

export type SessionStatus = "lobby" | "running" | "ended";

export type SessionPhase =
  | "lobby"
  | "show"
  | "locked"
  | "reveal"
  | "results"
  | "podium"
  | "ended";

export interface PublicSlide {
  id: string;
  position: number;
  type: string;
  title: string;
  timerSeconds: number | null;
  imageUrl: string | null;
  /** Slide data masked according to the current phase (answers hidden pre-reveal). */
  data: unknown;
}

export interface LobbyParticipant {
  id: string;
  displayName: string;
}

export interface SessionState {
  pin: string;
  status: SessionStatus;
  phase: SessionPhase;
  /** Server clock at broadcast time; clients render countdowns from this. */
  serverNow: number;
  /** Server clock ms epoch when the current phase ends (timer), if any. */
  phaseEndsAt: number | null;
  slideIndex: number | null;
  slidesCount: number;
  slide: PublicSlide | null;
  participants: LobbyParticipant[];
}

/** Full snapshot sent to a (re)joining player, including their own state. */
export interface PlayerSnapshot extends SessionState {
  self: {
    participantId: string;
    score: number;
    answeredSlideId: string | null;
  };
}

export interface StateDiff {
  phase?: SessionPhase;
  serverNow?: number;
  phaseEndsAt?: number | null;
  slideIndex?: number | null;
  slide?: PublicSlide | null;
  highlightedAnswerId?: string | null;
  /** Spinner slide: participant ids excluded from future spins on this slide. */
  spinnerExcludedIds?: string[];
}

const REVEALED_PHASES: readonly SessionPhase[] = [
  "reveal",
  "results",
  "podium",
  "ended",
];

/**
 * Returns the slide data as visible to clients in the given phase.
 * Quiz correctIndex is stripped until the reveal phases.
 */
export function maskSlideData(
  data: SlideData,
  phase: SessionPhase,
): unknown {
  if (data.type === "quiz") {
    const d = data as QuizSlideData;
    const base = {
      type: d.type,
      title: d.title,
      question: d.question,
      options: d.options,
    };
    return REVEALED_PHASES.includes(phase)
      ? { ...base, correctIndex: d.correctIndex }
      : base;
  }
  return data;
}
