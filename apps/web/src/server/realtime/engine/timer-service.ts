import type { Server } from "socket.io";
import { listRooms, type RoomRuntime } from "../store";
import { applyIntent } from "./session-engine";

/**
 * Re-arms slide timers after a process restart: recoverRooms() rebuilds rooms
 * from Postgres with the persisted phaseEndsAt; a "show" phase whose timer is
 * still in the future gets its setTimeout re-armed, one already past fires
 * "tick" immediately so the slide locks instead of staying answerable forever.
 */
export function resumeRoomTimers(io: Server): void {
  for (const room of listRooms()) {
    if (room.phase !== "show" || room.phaseEndsAt === null) continue;
    armRoomTimer(io, room, room.phaseEndsAt);
  }
}

/** Arms (or re-arms) the timer of a room; exported for tests and the janitor. */
export function armRoomTimer(io: Server, room: RoomRuntime, endsAt: number): void {
  if (room.timerHandle) clearTimeout(room.timerHandle);
  const delay = Math.max(0, endsAt - Date.now());
  room.timerHandle = setTimeout(() => {
    void applyIntent(io, room, "tick");
  }, delay);
}
