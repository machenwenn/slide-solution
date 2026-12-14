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
import { MAX_PARTICIPANTS_PER_SESSION } from "../../rate-limit";
import {
  enqueue,
  getOrLoadRoom,
  getRoom,
  roomName,
  type RoomParticipant,
  type RoomRuntime,
} from "../store";
import { allow, data, socketIp, type Ack } from "./context";
import {
  broadcastMembership,
  broadcastState,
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
  // Join is rate limited PER PIN (not per IP — venue Wi-Fi NATs share one IP)
  // plus a global budget against distributed PIN enumeration.
  if (
    !(await allow("join", parsed.data.pin)) ||
    !(await allow("joinGlobal", "global"))
  ) {
    cb?.({ ok: false, reason: "rate_limited" });
    return;
  }
  // Join is allowed at any moment of the session (lobby or any live phase);
  // only an ended session rejects it. getOrLoadRoom (not getRoom) so a join
  // never fails just because the room is not materialized in memory yet.
  const room = await getOrLoadRoom(parsed.data.pin);
  if (!room || !canJoinSession(room.status)) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  if (room.participants.size >= MAX_PARTICIPANTS_PER_SESSION) {
    cb?.({ ok: false, reason: "session_full" });
    return;
  }
  const participant = await prisma.participant.create({
    data: {
      sessionId: room.sessionId,
      displayName: parsed.data.displayName,
      reconnectToken: randomUUID(),
    },
  });
  const rp: RoomParticipant = {
    id: participant.id,
    displayName: participant.displayName,
    score: participant.score,
    reconnectToken: participant.reconnectToken,
    socketIds: new Set([socket.id]),
    lastReactAt: 0,
    kickedAt: null,
  };
  // Membership change, serialized on the session queue (vs concurrent kicks).
  await enqueue(room, () => {
    room.participants.set(participant.id, rp);
    return Promise.resolve();
  });
  socket.data = { role: "player", pin: room.pin, participantId: participant.id };
  await socket.join(roomName(room.pin));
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
  // Per-TOKEN budget as well, keyed by hash so the raw bearer token never
  // lands in a Redis key: a leaked token must not be brute-forceable at the
  // same speed from many IPs.
  const tokenHash = createHash("sha256").update(parsed.data.reconnectToken).digest("hex");
  if (!(await allow("rejoinToken", tokenHash))) {
    cb?.({ ok: false, reason: "rate_limited" });
    return;
  }
  const participant = await prisma.participant.findUnique({
    where: { reconnectToken: parsed.data.reconnectToken },
    include: { session: true },
  });
  // New joins are refused once ended (canJoinSession), but a player who was in
  // the session may rejoin within the grace window to see the thank-you screen.
  const s = participant?.session;
  const rejoinable =
    s &&
    (canJoinSession(s.status) ||
      isEndedSessionViewable(s.endedAt?.getTime() ?? null, Date.now(), endedSessionGraceMs()));
  if (!participant || !rejoinable) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  const room = await getOrLoadRoom(participant.session.pin);
  if (!room) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  // Validate + ROTATE the reconnect token FIRST, serialized per session: two
  // rejoins racing with the same token must not both succeed — the first
  // rotates, the second finds a stale (revoked) token and is rejected. Only on
  // success does the socket get a role and join the room: a rejected rejoin
  // must leave the socket with NO access to the session broadcasts. On
  // success the ack carries the NEW token; the old one no longer matches
  // anything and is effectively revoked. Every rejoin is audited
  // (rejoinCount / lastRejoinAt).
  const rotated = await enqueue(room, async (): Promise<string | null> => {
    const existing = room.participants.get(participant.id);
    const currentToken = existing?.reconnectToken ?? participant.reconnectToken;
    if (currentToken !== parsed.data.reconnectToken) return null;
    const newToken = randomUUID();
    await prisma.participant.update({
      where: { id: participant.id },
      data: {
        reconnectToken: newToken,
        rejoinCount: { increment: 1 },
        lastRejoinAt: new Date(),
        lastSeenAt: new Date(),
        kickedAt: null,
      },
    });
    if (existing) {
      // Multi-window/multi-device: the same session ID may be online from
      // several sockets at once — add this socket, keep the others.
      existing.socketIds.add(socket.id);
      existing.reconnectToken = newToken;
      // Rejoining clears a previous kick: same participant, score preserved.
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
  if (rotated === null) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  // Token validated and rotated: NOW the socket may join the room.
  socket.data = {
    role: "player",
    pin: room.pin,
    participantId: participant.id,
  };
  await socket.join(roomName(room.pin));
  broadcastState(io, room);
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
      void io.sockets.sockets.get(sid)?.leave(roomName(room.pin));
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
  if (!d.pin) return;
  const room = getRoom(d.pin);
  if (!room) return;
  if (d.role === "player" && d.participantId) {
    const participantId = d.participantId;
    // Membership change, serialized with answers/kicks on the session queue.
    void enqueue(room, () => {
      const p = room.participants.get(participantId);
      if (p) {
        // Multi-window: only remove THIS socket. The player leaves the displayed
        // roster (pseudo lists, spinner wheel) when their LAST socket goes away,
        // but never the persisted session — rejoin via the reconnect token
        // restores them with their score.
        p.socketIds.delete(socket.id);
        if (p.socketIds.size === 0) {
          refreshWheelColors(room, true);
          broadcastMembership(io, room);
        }
      }
      return Promise.resolve();
    });
    void prisma.participant
      .update({ where: { id: participantId }, data: { lastSeenAt: new Date() } })
      .catch(() => {});
  }
  if (d.role === "host") {
    room.hostSocketIds.delete(socket.id);
  }
}
