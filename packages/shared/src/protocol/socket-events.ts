import { z } from "zod";
import type {
  LobbyParticipant,
  PlayerSnapshot,
  SessionResults,
  SessionSlideEvent,
  SessionState,
  StateDiff,
} from "../session/session";
import { opaqueIdSchema } from "./input-limits";
import { REACTION_TYPES, type ReactionCounts, type ReactionType } from "../session/reactions";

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
  // host -> server (intents)
  HOST_HELLO: "host:hello",
  HOST_START: "host:start",
  HOST_NEXT: "host:next",
  HOST_NAVIGATE: "host:navigate",
  HOST_REVEAL: "host:reveal",
  HOST_LOCK: "host:lock",
  HOST_END: "host:end",
  /** Generic per-slide host action, dispatched to the current slide type's handler. */
  HOST_ACTION: "host:action",
  // player -> server
  PLAYER_JOIN: "player:join",
  PLAYER_REJOIN: "player:rejoin",
  PLAYER_ANSWER: "player:answer",
  /** Live emoji reaction; the server counts it and broadcasts `reaction`. */
  PLAYER_REACT: "player:react",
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
  pin: z.string().regex(/^\d{6}$/, "PIN must be exactly 6 digits"),
  reconnectToken: z.string().min(1).max(200),
});
export type ReconnectPayload = z.infer<typeof reconnectPayloadSchema>;

export const answerPayloadSchema = z.object({
  slideId: opaqueIdSchema,
  navigationRevision: z.number().int().min(0),
  payload: z.unknown(),
});
export type AnswerPayload = z.infer<typeof answerPayloadSchema>;

/**
 * Generic host action on the current slide (e.g. { action: "spin" },
 * { action: "highlight", payload: { answerId } }). The `payload` is validated
 * by the target slide type's handler against its own action schema.
 */
export const hostCommandPayloadSchema = z.object({
  commandId: z.string().trim().min(1).max(100),
  navigationRevision: z.number().int().min(0),
});
export type HostCommandPayload = z.infer<typeof hostCommandPayloadSchema>;

export const hostNavigationPayloadSchema = hostCommandPayloadSchema.extend({
  target: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("next") }),
    z.object({ kind: z.literal("previous") }),
    z.object({ kind: z.literal("slide"), slideId: opaqueIdSchema }),
  ]),
});
export type HostNavigationPayload = z.infer<typeof hostNavigationPayloadSchema>;

export const hostActionPayloadSchema = hostCommandPayloadSchema.extend({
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
        | "session_full";
    };

export type AnswerAck =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "invalid"
        | "wrong_slide"
        | "locked"
        | "duplicate"
        | "not_joined"
        | "rate_limited"
        | "stale_revision";
    };

export type HostCommandAck =
  | { ok: true; duplicate?: boolean; navigationRevision?: number; event?: SlideEventPayload }
  | { ok: false; reason: string };

export type HostActionAck = HostCommandAck;

export type SlideEventPayload = Omit<SessionSlideEvent, "navigationRevision"> & {
  navigationRevision?: number;
};

export type StatePayload = SessionState;
export type StateDiffPayload = StateDiff;

export interface LobbyUpdatePayload {
  participants: LobbyParticipant[];
}

export type ResultsPayload = Omit<SessionResults, "navigationRevision"> & {
  navigationRevision?: number;
};

export interface LeaderboardEntry {
  rank: number;
  participantId: string;
  displayName: string;
  score: number;
}

export interface LeaderboardPayload {
  entries: LeaderboardEntry[];
  navigationRevision?: number;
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
  | { ok: false; reason: "invalid" | "not_joined" | "rate_limited" | "session_ended" | "lobby" | "persistence_failed" };

