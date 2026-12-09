import { z } from "zod";
import type {
  LobbyParticipant,
  PlayerSnapshot,
  SessionState,
  StateDiff,
} from "./session";
import { REACTION_TYPES, type ReactionCounts, type ReactionType } from "./reactions";
import type { SlideAggregate } from "./slides";

// Socket.IO event contracts, typed once here and imported by both sides.
// Changing an event means updating this file first (AGENTS.md).
// Convention: client -> server payloads are Zod-validated (untrusted input);
// server -> client payloads are plain types (trusted, produced by the server).
// The contract is slide-type agnostic: per-slide behavior travels through
// the generic host:action / slide:event channels, dispatched by the current
// slide type's handler. See docs/architecture.md §4-§5.

export const SOCKET_EVENTS = {
  // server -> clients
  STATE: "state",
  STATE_DIFF: "state_diff",
  LOBBY_UPDATE: "lobby_update",
  RESULTS: "results",
  LEADERBOARD: "leaderboard",
  /** Type-specific server -> room event (e.g. spinner draw); see SlideEventPayload. */
  SLIDE_EVENT: "slide:event",
  /** Live participant reaction broadcast to the whole room (see ReactionPayload). */
  REACTION: "reaction",
  /** Sent to a single player socket when the host removes them from the session. */
  KICKED: "kicked",
  // host -> server (intents)
  HOST_HELLO: "host:hello",
  HOST_START: "host:start",
  HOST_NEXT: "host:next",
  HOST_REVEAL: "host:reveal",
  HOST_LOCK: "host:lock",
  HOST_END: "host:end",
  /** Host removes a participant from the session (moderation). */
  HOST_KICK: "host:kick",
  /** Host removes a participant AND bans their display name from rejoining. */
  HOST_BAN: "host:ban",
  /** Generic per-slide host action, dispatched to the current slide type's handler. */
  HOST_ACTION: "host:action",
  // player -> server
  PLAYER_JOIN: "player:join",
  PLAYER_REJOIN: "player:rejoin",
  PLAYER_ANSWER: "player:answer",
  /** Live emoji reaction; the server counts it and broadcasts `reaction`. */
  PLAYER_REACT: "player:react",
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
  // Validated per slide type against the definition's playerPayloadSchema.
  payload: z.unknown(),
});
export type AnswerPayload = z.infer<typeof answerPayloadSchema>;

/**
 * Generic host action on the current slide (e.g. { action: "spin" },
 * { action: "highlight", payload: { answerId } }). The `payload` is validated
 * by the target slide type's handler against its own action schema.
 */
export const hostActionPayloadSchema = z.object({
  action: z.string().trim().min(1).max(50),
  payload: z.unknown().optional(),
});
export type HostActionPayload = z.infer<typeof hostActionPayloadSchema>;

export const pinPayloadSchema = z.object({
  pin: z.string().regex(/^\d{6}$/, "PIN must be exactly 6 digits"),
});
export type PinPayload = z.infer<typeof pinPayloadSchema>;

export const reactPayloadSchema = z.object({
  type: z.enum(REACTION_TYPES),
});
export type ReactPayload = z.infer<typeof reactPayloadSchema>;

/** Host -> server: remove one participant from the current session. */
export const hostKickPayloadSchema = z.object({
  participantId: z.string().min(1),
});

export type HostKickPayload = z.infer<typeof hostKickPayloadSchema>;

/** Host -> server: remove a participant and ban their display name. */
export const hostBanPayloadSchema = z.object({
  participantId: z.string().min(1),
});

export type HostBanPayload = z.infer<typeof hostBanPayloadSchema>;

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
  | {
      ok: false;
      reason:
        | "session_not_found"
        | "session_ended"
        | "invalid"
        | "rate_limited"
        | "session_full"
        | "banned";
    };

export type AnswerAck =
  | { ok: true }
  | {
      ok: false;
      reason: "invalid" | "wrong_slide" | "locked" | "duplicate" | "not_joined" | "rate_limited";
    };

export type HostActionAck =
  | { ok: true; /** echoed when the action broadcast a slide:event to the room */ event?: SlideEventPayload }
  | { ok: false; reason: string };

export type HostKickAck =
  | { ok: true }
  | { ok: false; reason: "invalid" | "session_not_found" | "forbidden" | "not_found" };

export type HostBanAck = HostKickAck;

/** Type-specific event broadcast to the whole room by a slide handler. */
export interface SlideEventPayload {
  slideId: string;
  /** Handler-defined event name, e.g. "spin_result". */
  name: string;
  /** Handler-defined payload (typed in the slide type's module, e.g. SpinResultPayload). */
  data: unknown;
}

export type StatePayload = SessionState;
export type StateDiffPayload = StateDiff;

export interface LobbyUpdatePayload {
  participants: LobbyParticipant[];
}

export interface ResultsPayload {
  slideId: string;
  aggregate: SlideAggregate;
  /** Type-specific extras (e.g. the open-text wall under `answers`). */
  extras?: Record<string, unknown>;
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

/**
 * Broadcast on every accepted reaction. `counts` is the full per-type tally
 * (idempotent snapshot, so reconnecting screens can resync from it).
 */
export interface ReactionPayload {
  type: ReactionType;
  counts: ReactionCounts;
}

export type ReactAck =
  | { ok: true }
  | { ok: false; reason: "invalid" | "not_joined" | "rate_limited" | "session_ended" };

