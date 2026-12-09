import type { ReactionCounts } from "./reactions";
import { getSlideDefinition, type SlideData } from "./slides";

// Session state shapes exchanged over Socket.IO. The server is the only
// writer (ADR 0004); clients render these snapshots and emit intents.

export type SessionStatus = "lobby" | "running" | "ended";

export type SessionPhase =
  | "lobby"
  | "show"
  | "locked"
  | "reveal"
  | "leaderboard"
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

/**
 * Canonical form of a display name for ban matching: bans are keyed on the
 * normalized name so "Alice", " alice " and "ALICE" are the same ban target.
 */
export function normalizeDisplayName(name: string): string {
  return name.trim().toLowerCase();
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
  /**
   * Per-slide transient state owned by the current slide type's handler
   * (e.g. spinner exclusions, highlighted answer). Reset on every slide change.
   */
  slideState: Record<string, unknown>;
  /** Live reaction tallies for the session (server-counted, zeroed at launch). */
  reactions: ReactionCounts;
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
  /** Merged per-slide transient state owned by the current slide type's handler. */
  slideState?: Record<string, unknown>;
}

/**
 * Returns the slide data as visible to clients in the given phase.
 * Delegates to the slide type's own `mask` (e.g. quiz hides correctIndex
 * until the reveal phases); types without a mask are passed through.
 */
export function maskSlideData(
  data: SlideData,
  phase: SessionPhase,
): unknown {
  const def = getSlideDefinition(data.type);
  if (def?.mask) return def.mask(data, phase);
  return data;
}

/**
 * Join rule: a participant may join (or rejoin) at any moment of a session —
 * lobby or any live phase (show / locked / reveal / leaderboard) — and
 * only an ended session blocks new joins. The phase is irrelevant here; the
 * status alone decides, so late joiners can always get in until the game ends.
 */
export function canJoinSession(status: SessionStatus): boolean {
  return status !== "ended";
}
