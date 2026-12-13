import type { Server } from "socket.io";
import { applyHostIntent, type HostIntent } from "@slide-solution/shared";
import { enqueue, type RoomRuntime } from "../store";
import { refreshWheelColors } from "./broadcast-service";
import { executeEffect } from "./effect-runner";

// The session engine: the only writer of room state (ADR 0004). Sockets emit
// intents; the pure machine in @slide-solution/shared decides transitions;
// this module applies the resulting state and executes the effects.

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
): Promise<boolean> {
  return enqueue(room, () => applyIntentNow(io, room, intent));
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
  const result = applyHostIntent(room, intent, Date.now());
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
  if (result.state.phase === "show") room.slideShownAt = Date.now();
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
