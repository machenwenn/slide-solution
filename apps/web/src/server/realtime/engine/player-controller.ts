import { createHash, randomUUID } from "node:crypto";
import type { Server, Socket } from "socket.io";
import {
  SOCKET_EVENTS,
  canJoinSession,
  isEndedSessionViewable,
  joinPayloadSchema,
  reconnectPayloadSchema,
  type JoinAck,
} from "@slide-solution/shared";
import { prisma } from "../../db";
import { endedSessionGraceMs } from "../../ended-grace";
import { unregisterHostSocket } from "../host-sessions";
import { admitParticipant } from "../participant-admission";
import { restoreSpinnerEligibility } from "../slide-handlers/spinner";
import {
  enqueue,
  getOrLoadOpenRoomByPin,
  getOrLoadRoom,
  getRoom,
  roomName,
  type RoomParticipant,
  type RoomRuntime,
} from "../store";
import { allow, data, socketIp, type Ack } from "./context";
import {
  broadcastMembership,
  buildPlayerSnapshot,
  refreshWheelColors,
} from "./broadcast-service";

// Player membership lifecycle: join, rejoin via reconnect token, disconnect
// bookkeeping, and the kick operation used by the host controller.

export async function handlePlayerJoin(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<JoinAck>,
): Promise<void> {
  const parsed = joinPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    cb?.({ ok: false, reason: "invalid" });
    return;
  }
  if (
    !(await allow("join", parsed.data.pin)) ||
    !(await allow("joinGlobal", "global"))
  ) {
    cb?.({ ok: false, reason: "rate_limited" });
    return;
  }
  const room = await getOrLoadOpenRoomByPin(parsed.data.pin);
  if (!room || !canJoinSession(room.status)) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  const admission = await admitParticipant(
    room.sessionId,
    parsed.data.displayName,
    randomUUID(),
  );
  if (!admission.ok) {
    cb?.({ ok: false, reason: admission.reason });
    return;
  }
  const participant = admission.participant;
  const rp: RoomParticipant = {
    id: participant.id,
    displayName: participant.displayName,
    score: participant.score,
    reconnectToken: participant.reconnectToken,
    socketIds: new Set([socket.id]),
    lastReactAt: 0,
    kickedAt: null,
  };
  const attached = await enqueue(room, () => {
    if (getRoom(room.sessionId) !== room || !canJoinSession(room.status)) {
      return Promise.resolve(false);
    }
    room.participants.set(participant.id, rp);
    return Promise.resolve(true);
  });
  if (!attached) {
    await prisma.participant.delete({ where: { id: participant.id } }).catch(() => {});
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  socket.data = {
    role: "player",
    pin: room.pin,
    sessionId: room.sessionId,
    participantId: participant.id,
  };
  await socket.join(roomName(room.sessionId));
  refreshWheelColors(room, true);
  broadcastMembership(io, room);
  cb?.({
    ok: true,
    participantId: participant.id,
    reconnectToken: rp.reconnectToken,
    state: buildPlayerSnapshot(room, participant.id),
  });
}

export async function handlePlayerRejoin(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<JoinAck>,
): Promise<void> {
  const parsed = reconnectPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    cb?.({ ok: false, reason: "invalid" });
    return;
  }
  if (!(await allow("rejoin", socketIp(socket)))) {
    cb?.({ ok: false, reason: "rate_limited" });
    return;
  }
  const tokenHash = createHash("sha256").update(parsed.data.reconnectToken).digest("hex");
  if (!(await allow("rejoinToken", tokenHash))) {
    cb?.({ ok: false, reason: "rate_limited" });
    return;
  }
  const participant = await prisma.participant.findUnique({
    where: { reconnectToken: parsed.data.reconnectToken },
    include: { session: true },
  });
  const session = participant?.session;
  const rejoinable =
    session &&
    (canJoinSession(session.status) ||
      isEndedSessionViewable(session.endedAt?.getTime() ?? null, Date.now(), endedSessionGraceMs()));
  if (!participant || !session || session.pin !== parsed.data.pin || !rejoinable) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  const room = await getOrLoadRoom(session.id);
  if (!room || room.sessionId !== session.id) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  let rotated: string | null;
  try {
    rotated = await enqueue(room, async (): Promise<string | null> => {
      const existing = room.participants.get(participant.id);
      const newToken = randomUUID();
      const updated = await prisma.participant.updateMany({
        where: {
          id: participant.id,
          sessionId: session.id,
          reconnectToken: parsed.data.reconnectToken,
          session: { pin: parsed.data.pin },
        },
        data: {
          reconnectToken: newToken,
          rejoinCount: { increment: 1 },
          lastRejoinAt: new Date(),
          lastSeenAt: new Date(),
          kickedAt: null,
        },
      });
      if (updated.count !== 1) return null;
      restoreSpinnerEligibility(room, participant.id);
      if (existing) {
        existing.socketIds.add(socket.id);
        existing.reconnectToken = newToken;
        existing.kickedAt = null;
      } else {
        room.participants.set(participant.id, {
          id: participant.id,
          displayName: participant.displayName,
          score: participant.score,
          reconnectToken: newToken,
          socketIds: new Set([socket.id]),
          lastReactAt: 0,
          kickedAt: null,
        });
      }
      return newToken;
    });
  } catch {
    console.error("Participant rejoin persistence failed");
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  if (rotated === null) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  const previous = data(socket);
  const changesMembership =
    previous.sessionId !== room.sessionId || previous.participantId !== participant.id;
  if (changesMembership && previous.sessionId !== room.sessionId) {
    await socket.join(roomName(room.sessionId));
  }
  if (changesMembership && previous.sessionId) {
    const previousRoom = getRoom(previous.sessionId);
    await socket.leave(roomName(previous.sessionId));
    if (previousRoom) {
      await enqueue(previousRoom, () => {
        if (previous.role === "player" && previous.participantId) {
          const previousParticipant = previousRoom.participants.get(previous.participantId);
          previousParticipant?.socketIds.delete(socket.id);
          if (previousParticipant?.socketIds.size === 0) {
            refreshWheelColors(previousRoom, true);
            broadcastMembership(io, previousRoom);
          }
        }
        if (previous.role === "host") {
          unregisterHostSocket(socket.id);
          previousRoom.hostSocketIds.delete(socket.id);
        }
        return Promise.resolve();
      });
    }
  }
  if (!changesMembership || previous.sessionId === room.sessionId) {
    await socket.join(roomName(room.sessionId));
  }
  socket.data = {
    role: "player",
    pin: room.pin,
    sessionId: room.sessionId,
    participantId: participant.id,
  };
  refreshWheelColors(room, true);
  broadcastMembership(io, room);
  cb?.({
    ok: true,
    participantId: participant.id,
    reconnectToken: rotated,
    state: buildPlayerSnapshot(room, participant.id),
  });
}

/**
 * Host kick: marks the participant as kicked (`kickedAt` = latest kick time,
 * a re-kick overwrites it) and detaches their socket (`kicked` event + leave
 * room), but the participant STAYS in the room and in Postgres — score and
 * answers are preserved, so the roster never shrinks and the CSV export
 * keeps every player. A kicked player may rejoin (rejoin clears `kickedAt`).
 * Returns the kicked participant (undefined when the id is unknown).
 */
export function kickParticipant(
  io: Server,
  room: RoomRuntime,
  participantId: string,
): Promise<RoomParticipant | undefined> {
  // Serialized with answers/reactions/rejoins on the session queue: a kick
  // enqueued while an answer is being validated must win — the answer's
  // authorization checks re-run inside the queue, after the kick.
  return enqueue(room, async () => {
    const participant = room.participants.get(participantId);
    if (!participant) return undefined;
    const kickedAt = Date.now();
    participant.kickedAt = kickedAt;
    // Detach EVERY connected window/device of the participant (same session ID
    // may be online from several sockets): each receives `kicked`.
    for (const sid of participant.socketIds) {
      io.to(sid).emit(SOCKET_EVENTS.KICKED);
      void io.sockets.sockets.get(sid)?.leave(roomName(room.sessionId));
    }
    participant.socketIds.clear();
    await prisma.participant
      .update({
        where: { id: participant.id },
        data: { kickedAt: new Date(kickedAt), lastSeenAt: new Date() },
      })
      .catch(() => {});
    refreshWheelColors(room, true);
    broadcastMembership(io, room);
    return participant;
  });
}

export function handleDisconnect(io: Server, socket: Socket): void {
  const d = data(socket);
  unregisterHostSocket(socket.id);
  if (!d.sessionId) return;
  const room = getRoom(d.sessionId);
  if (!room) return;
  if (d.role === "player" && d.participantId) {
    const participantId = d.participantId;
    const sessionId = room.sessionId;
    void enqueue(room, () => {
      const p = room.participants.get(participantId);
      if (p) {
        p.socketIds.delete(socket.id);
        if (p.socketIds.size === 0) {
          refreshWheelColors(room, true);
          broadcastMembership(io, room);
        }
      }
      return Promise.resolve();
    });
    void prisma.participant
      .updateMany({
        where: { id: participantId, sessionId },
        data: { lastSeenAt: new Date() },
      })
      .catch(() => {});
  }
  if (d.role === "host") {
    room.hostSocketIds.delete(socket.id);
  }
}
