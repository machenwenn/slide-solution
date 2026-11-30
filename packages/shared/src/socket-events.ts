import { z } from "zod";
import type {
  LobbyParticipant,
  PlayerSnapshot,
  SessionState,
  StateDiff,
} from "./session";
import type { SlideAggregate } from "./slides";

// Socket.IO event contracts, typed once here and imported by both sides.
// Changing an event means updating this file first (AGENTS.md).
// Convention: client -> server payloads are Zod-validated (untrusted input);
// server -> client payloads are plain types (trusted, produced by the server).
// See docs/architecture.md §4.

export const SOCKET_EVENTS = {
  // server -> clients
  STATE: "state",
  STATE_DIFF: "state_diff",
  LOBBY_UPDATE: "lobby_update",
  RESULTS: "results",
  LEADERBOARD: "leaderboard",
  PODIUM: "podium",
  SPIN_RESULT: "spin_result",
  // host -> server (intents)
  HOST_HELLO: "host:hello",
  HOST_START: "host:start",
  HOST_NEXT: "host:next",
  HOST_REVEAL: "host:reveal",
  HOST_LOCK: "host:lock",
  HOST_HIGHLIGHT: "host:highlight",
  HOST_SPIN: "host:spin",
  HOST_SPIN_REMOVE: "host:spin_remove",
  HOST_END: "host:end",
  // player -> server
  PLAYER_JOIN: "player:join",
  PLAYER_REJOIN: "player:rejoin",
  PLAYER_ANSWER: "player:answer",
  PLAYER_LEAVE: "player:leave",
  // spectator (projector) -> server
  VIEWER_HELLO: "viewer:hello",
} as const;

export type SocketEventName = (typeof SOCKET_EVENTS)[keyof typeof SOCKET_EVENTS];

// ---- client -> server payloads (Zod-validated) ----

export const joinPayloadSchema = z.object({
  pin: z.string().regex(/^\d{6}$/, "PIN must be exactly 6 digits"),
  displayName: z.string().trim().min(1).max(30),
});
export type JoinPayload = z.infer<typeof joinPayloadSchema>;

export const reconnectPayloadSchema = z.object({
  reconnectToken: z.string().min(1),
});
export type ReconnectPayload = z.infer<typeof reconnectPayloadSchema>;

export const answerPayloadSchema = z.object({
  slideId: z.string().min(1),
  // Validated per slide type against slideDefinitions[type].playerPayloadSchema.
  payload: z.unknown(),
});
export type AnswerPayload = z.infer<typeof answerPayloadSchema>;

export const highlightPayloadSchema = z.object({
  answerId: z.string().min(1),
});
export type HighlightPayload = z.infer<typeof highlightPayloadSchema>;

export const spinRemovePayloadSchema = z.object({
  participantId: z.string().min(1),
});

export type SpinRemovePayload = z.infer<typeof spinRemovePayloadSchema>;

export const pinPayloadSchema = z.object({
  pin: z.string().regex(/^\d{6}$/, "PIN must be exactly 6 digits"),
});
export type PinPayload = z.infer<typeof pinPayloadSchema>;

// Host hello additionally relies on the session cookie (handshake headers),
// verified server-side; ownership of the session's deck is checked.
export type HostHelloAck =
  | { ok: true; state: SessionState }
  | { ok: false; reason: "unauthorized" | "session_not_found" | "not_owner" | "rate_limited" };

export type ViewerHelloAck =
  | { ok: true; state: SessionState }
  | { ok: false; reason: "session_not_found" | "session_ended" };

// ---- server acks / broadcasts ----

export type JoinAck =
  | { ok: true; participantId: string; reconnectToken: string; state: PlayerSnapshot }
  | { ok: false; reason: "session_not_found" | "session_ended" | "invalid" | "rate_limited" };

export type AnswerAck =
  | { ok: true }
  | {
      ok: false;
      reason: "invalid" | "wrong_slide" | "locked" | "duplicate" | "not_joined" | "rate_limited";
    };

export type StatePayload = SessionState;
export type StateDiffPayload = StateDiff;

export interface LobbyUpdatePayload {
  participants: LobbyParticipant[];
}

export interface OpenTextAnswerView {
  id: string;
  displayName: string;
  text: string;
  receivedAt: number;
  highlighted: boolean;
}

export interface ResultsPayload {
  slideId: string;
  aggregate: SlideAggregate;
  /** Open-text slides only: the wall of answers (newest first, capped). */
  answers?: OpenTextAnswerView[];
}

export interface LeaderboardEntry {
  rank: number;
  participantId: string;
  displayName: string;
  score: number;
}

export interface LeaderboardPayload {
  entries: LeaderboardEntry[];
}

export interface PodiumPayload {
  top: LeaderboardEntry[];
}

// ---- spinner wheel ----
// The server draws the winner (pickSpinnerWinner) and broadcasts the result;
// clients only run the animation. eligibleIds = participants still in the
// draw for this slide; excludedIds = removed by the host for future spins.

export interface SpinResultPayload {
  slideId: string;
  winnerId: string;
  winnerName: string;
  eligibleIds: string[];
  excludedIds: string[];
  /** Server clock ms of the draw; used by clients as the spin animation key. */
  spunAt: number;
}

export type SpinAck =
  | { ok: true; result: SpinResultPayload }
  | {
      ok: false;
      reason:
        | "invalid"
        | "forbidden"
        | "session_not_found"
        | "wrong_slide"
        | "no_eligible"
        | "not_found";
    };

export type SpinRemoveAck =
  | { ok: true }
  | { ok: false; reason: "invalid" | "forbidden" | "session_not_found" | "not_found" };
