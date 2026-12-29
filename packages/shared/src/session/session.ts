import type { ReactionCounts } from "./reactions";
import { getReadingSlideDefinition, type SlideAggregate, type SlideData } from "../slides";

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

export type NavigationMode = "live" | "review";
export type SlideCollectionStatus = "open" | "closed";

export interface SessionResults {
  slideId: string;
  aggregate: SlideAggregate;
  extras?: Record<string, unknown>;
  navigationRevision: number;
}

export interface SessionSlideEvent {
  slideId: string;
  name: string;
  data: unknown;
  navigationRevision: number;
}

export interface SlideProgress {
  visitCount: number;
  collectionStatus: SlideCollectionStatus;
  correctionVisible: boolean;
  resultsVisible: boolean;
  phase: SessionPhase;
  slideState: Record<string, unknown>;
  slideEvent: SessionSlideEvent | null;
  results: SessionResults | null;
  shownAt: number | null;
}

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
  /** Legacy moderation timestamp retained for historical exports only. */
  kickedAt: string | null;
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
  navigationRevision: number;
  navigationMode: NavigationMode;
  results: SessionResults | null;
  slideEvent: SessionSlideEvent | null;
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
    displayName: string;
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
  navigationRevision?: number;
  navigationMode?: NavigationMode;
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
  const def = getReadingSlideDefinition(data.type);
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

/**
 * Grace period after a session ends during which the ended state (thank-you
 * screen) stays viewable: /host/[pin] and /s/[pin] keep rendering (instead of
 * 404) and viewers/rejoiners can still read the final state. Afterwards the PIN
 * 404s like an unknown session. 10 minutes: long enough to read the podium on
 * the projector, short enough that a PIN is not "occupied" forever.
 */
export const ENDED_SESSION_GRACE_MS = 10 * 60 * 1000;

/**
 * Pure check: is an ended session still within its viewable grace window?
 * `endedAt` is a ms epoch (null when the end was never persisted → treat as
 * still viewable so a crash between "end" and "persist" never 404s early).
 */
export function isEndedSessionViewable(
  endedAt: number | null,
  now: number,
  graceMs: number = ENDED_SESSION_GRACE_MS,
): boolean {
  if (endedAt === null) return true;
  return now - endedAt <= graceMs;
}

/**
 * Staleness budget for sessions that are never explicitly ended (host closed
 * the tab, crash, deploy): a lobby is reaped after 2 h, a running session
 * after 12 h. Used by the in-process janitor and mirrored by the DB-level
 * cleanup cron (scripts/cleanup-stale-sessions.sh) — keep both in sync.
 */
export const LOBBY_STALE_MS = 2 * 60 * 60 * 1000; // 2 hours
export const RUNNING_STALE_MS = 12 * 60 * 60 * 1000; // 12 hours

/**
 * Pure staleness check (unit-tested here, used by the server janitor).
 * `createdAt`/`startedAt` are ms epochs; a running session ages from
 * `startedAt` (falling back to `createdAt` if the start was never persisted).
 */
export function isSessionStale(
  session: { status: SessionStatus; createdAt: number; startedAt: number | null },
  now: number,
): boolean {
  if (session.status === "ended") return false;
  if (session.status === "running") {
    const since = session.startedAt ?? session.createdAt;
    return now - since >= RUNNING_STALE_MS;
  }
  return now - session.createdAt >= LOBBY_STALE_MS;
}
