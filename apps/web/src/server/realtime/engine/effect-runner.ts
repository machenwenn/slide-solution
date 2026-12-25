import type { Server } from "socket.io";
import type { Effect } from "@slide-solution/shared";
import { prisma } from "../../db";
import { removeRoom, type RoomRuntime } from "../store";
import { broadcastState, emitLeaderboard, emitResults } from "./broadcast-service";
import { armRoomTimer } from "./timer-service";

export async function executeEffect(io: Server, room: RoomRuntime, effect: Effect): Promise<void> {
  switch (effect.type) {
    case "persist":
      await prisma.gameSession.update({
        where: { id: room.sessionId },
        data: {
          status: room.status,
          phase: room.phase,
          currentSlideIndex: room.slideIndex,
          phaseEndsAt: room.phaseEndsAt ? new Date(room.phaseEndsAt) : null,
          slideShownAt: room.slideShownAt ? new Date(room.slideShownAt) : null,
          ...(room.startedAt ? { startedAt: new Date(room.startedAt) } : {}),
          ...(room.status === "ended" ? { endedAt: new Date() } : {}),
        },
      });
      break;
    case "state":
      broadcastState(io, room);
      break;
    case "results":
      await emitResults(io, room, effect.slideIndex, effect.shownAt, {
        fromPhase: effect.fromPhase,
        fromSlideId: effect.fromSlideId,
      });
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
