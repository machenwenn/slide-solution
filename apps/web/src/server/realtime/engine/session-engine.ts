import type { Server } from "socket.io";
import { applyHostIntent, getReadingSlideDefinition, type HostIntent } from "@slide-solution/shared";
import { enqueue, type RoomRuntime } from "../store";
import {
  reloadRoomScores,
  ScoreAttributionError,
  ScoreConflictError,
} from "../slide-handlers/score-attribution";
import { ScoreTimingError } from "../slide-handlers/quiz-scoring";
import { refreshWheelColors } from "./broadcast-service";
import { executeEffect } from "./effect-runner";

// Register inside enqueue, but never await a write there. Each key has its
// own tail so unrelated players can persist concurrently. Writes must never
// wait on the room queue: transitions below drain these tails before scoring.
const writes = new WeakMap<RoomRuntime, Map<string, Promise<boolean>>>();

export function scheduleAnswerWrite(
  room: RoomRuntime,
  key: string,
  once: boolean,
  persist: () => Promise<void>,
): Promise<boolean> | null {
  const tails = writes.get(room) ?? new Map<string, Promise<boolean>>();
  writes.set(room, tails);
  const previous = tails.get(key);
  if (once && previous) return null;
  const pending = (previous ?? Promise.resolve(true))
    .then(persist)
    .then(() => true, (error: unknown) => {
      console.error("Answer persistence failed", error);
      return false;
    })
    .finally(() => {
      if (tails.get(key) === pending) tails.delete(key);
    });
  tails.set(key, pending);
  return pending;
}

// The session engine: the only writer of room state (ADR 0004). Sockets emit
// intents; the pure machine in @slide-solution/shared decides transitions;
// this module applies the resulting state and executes the effects.

function captureRoom(room: RoomRuntime) {
  return {
    status: room.status,
    phase: room.phase,
    slideIndex: room.slideIndex,
    phaseEndsAt: room.phaseEndsAt,
    serverNow: room.serverNow,
    slideShownAt: room.slideShownAt,
    startedAt: room.startedAt,
    slideState: room.slideState,
  };
}

function restoreRoom(room: RoomRuntime, snapshot: ReturnType<typeof captureRoom>): void {
  room.status = snapshot.status;
  room.phase = snapshot.phase;
  room.slideIndex = snapshot.slideIndex;
  room.phaseEndsAt = snapshot.phaseEndsAt;
  room.serverNow = snapshot.serverNow;
  room.slideShownAt = snapshot.slideShownAt;
  room.startedAt = snapshot.startedAt;
  room.slideState = snapshot.slideState;
}

function hasUncertainScoreOrigin(room: RoomRuntime, intent: HostIntent): boolean {
  const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  if (!slide || !slide.timerSeconds || room.slideShownAt !== null) return false;
  const definition = getReadingSlideDefinition(slide.type);
  const scoresOnIntent = intent === "reveal"
    ? (room.phase === "show" || room.phase === "locked") && definition?.revealsAnswer === true
    : intent === "next" &&
      (room.phase === "show" || room.phase === "locked") &&
      definition?.revealOnAdvance === true;
  return scoresOnIntent;
}

/**
 * Applies a host intent to a room and executes the resulting effects.
 * Serialized per session: host intents, timer ticks and the quiz auto-lock
 * can fire concurrently — the queue keeps their check-then-write sections
 * from interleaving (e.g. two transitions racing on the same phase).
 */
export function applyIntent(
  io: Server,
  room: RoomRuntime,
  intent: HostIntent,
  guard?: () => boolean,
): Promise<boolean> {
  return enqueue(room, async () => {
    const tails = writes.get(room);
    if (tails?.size) await Promise.all(tails.values());
    if (guard && !guard()) return false;
    if (hasUncertainScoreOrigin(room, intent)) return false;
    const snapshot = captureRoom(room);
    try {
      return await applyIntentNow(io, room, intent);
    } catch (error) {
      if (
        error instanceof ScoreTimingError ||
        error instanceof ScoreConflictError ||
        error instanceof ScoreAttributionError
      ) {
        restoreRoom(room, snapshot);
        await reloadRoomScores(room).catch(() => {});
        return false;
      }
      throw error;
    }
  });
}

async function applyIntentNow(
  io: Server,
  room: RoomRuntime,
  intent: HostIntent,
): Promise<boolean> {
  // Captured before the state update: a results effect for the LEAVING slide
  // (reveal on advance, e.g. into a leaderboard slide) must use the leaving slide's
  // shownAt for the speed bonus, not the new slide's.
  const leavingSlideShownAt = room.slideShownAt;
  const now = Date.now();
  const result = applyHostIntent(room, intent, now);
  if (!result.ok) return false;
  if (result.state.slideIndex !== room.slideIndex) {
    // Per-slide transient state (owned by the slide type's handler) resets
    // when the slide changes.
    room.slideState = {};
  }
  room.phase = result.state.phase;
  room.status = result.state.status;
  room.slideIndex = result.state.slideIndex;
  room.phaseEndsAt = result.state.phaseEndsAt;
  room.serverNow = result.state.serverNow;
  if (result.state.phase === "show") room.slideShownAt = now;
  if (intent === "start" && !room.startedAt) room.startedAt = Date.now();
  refreshWheelColors(room, false);
  for (const effect of result.effects) {
    if (
      effect.type === "results" &&
      effect.slideIndex !== room.slideIndex &&
      leavingSlideShownAt !== null
    ) {
      await executeEffect(io, room, { ...effect, shownAt: leavingSlideShownAt });
    } else {
      await executeEffect(io, room, effect);
    }
  }
  return true;
}
