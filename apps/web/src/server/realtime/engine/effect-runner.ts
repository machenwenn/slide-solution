import type { Server } from "socket.io";
import type { Effect } from "@slide-solution/shared";
import { removeRoom, type RoomRuntime } from "../store";
import { broadcastState, emitLeaderboard, emitResults } from "./broadcast-service";
import { persistRoomState } from "./persistence-service";
import { armRoomTimer } from "./timer-service";

export async function executeEffect(io: Server, room: RoomRuntime, effect: Effect): Promise<void> {
  switch (effect.type) {
    case "persist":
      await persistRoomState(room, effect.command);
      break;
    case "state":
      broadcastState(io, room);
      break;
    case "results":
      await emitResults(
        io,
        room,
        effect.slideIndex,
        effect.shownAt,
        {
          fromPhase: effect.fromPhase,
          fromSlideId: effect.fromSlideId,
          fromNavigationRevision: effect.fromNavigationRevision,
          command: effect.command,
        },
        effect.readOnly,
      );
      break;
    case "leaderboard":
      emitLeaderboard(io, room);
      break;
    case "timer":
      armRoomTimer(io, room, effect.endsAt);
      break;
    case "timer_clear":
      if (room.timerHandle) clearTimeout(room.timerHandle);
      room.timerHandle = null;
      break;
    case "session_ended":
      removeRoom(room.sessionId, room);
      break;
  }
}
