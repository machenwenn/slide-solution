import type { Server } from "socket.io";
import { getRoom, listRooms, type RoomRuntime } from "../store";
import { applyIntent } from "./session-engine";

/**
 * Re-arms slide timers after a process restart: recoverRooms() rebuilds rooms
 * from Postgres with the persisted phaseEndsAt; a "show" phase whose timer is
 * still in the future gets its setTimeout re-armed, one already past fires
 * "tick" immediately so the slide locks instead of staying answerable forever.
 */
export function resumeRoomTimers(io: Server): void {
  for (const room of listRooms()) {
    if (room.navigationMode !== "live" || room.phase !== "show" || room.phaseEndsAt === null) continue;
    armRoomTimer(io, room, room.phaseEndsAt);
  }
}

/** Arms (or re-arms) the timer of a room; exported for tests and the janitor. */
export function armRoomTimer(io: Server, room: RoomRuntime, endsAt: number): void {
  if (room.timerHandle) clearTimeout(room.timerHandle);
  const delay = Math.max(0, endsAt - Date.now());
  const phase = room.phase;
  const slideIndex = room.slideIndex;
  const navigationRevision = room.navigationRevision;
  const navigationMode = room.navigationMode;
  const slideId = room.slideIndex === null ? null : room.slides[room.slideIndex]?.id ?? null;
  const isCurrentTimer = () =>
    getRoom(room.sessionId) === room &&
    room.phase === phase &&
    room.navigationRevision === navigationRevision &&
    room.navigationMode === navigationMode &&
    room.phaseEndsAt === endsAt &&
    room.slideIndex === slideIndex &&
    (room.slideIndex === null ? null : room.slides[room.slideIndex]?.id ?? null) === slideId;
  const handle = setTimeout(() => {
    if (room.timerHandle !== handle) return;
    room.timerHandle = null;
    void applyIntent(io, room, "tick", isCurrentTimer).then((applied) => {
      // A tick can fire a fraction early: Node truncates fractional setTimeout
      // delays down and the monotonic timer clock can lead Date.now(), so the
      // callback may run while now < phaseEndsAt. The machine refuses such a
      // tick (it must not lock before the deadline) and nothing else would
      // re-arm — the slide would stay answerable past its deadline forever.
      // Re-arm for the remaining delay instead; the delay shrinks to 0 and
      // the next firing applies. Dead rooms (removed from the store) and
      // rooms that left "show" meanwhile are never re-armed.
      if (!applied && isCurrentTimer()) armRoomTimer(io, room, endsAt);
    }).catch((error: unknown) => console.error("Timer transition failed", error));
  }, delay);
  room.timerHandle = handle;
}
