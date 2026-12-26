import type { Server, Socket } from "socket.io";
import {
  SOCKET_EVENTS,
  hostActionPayloadSchema,
  hostKickPayloadSchema,
  isEndedSessionViewable,
  isQuizCategory,
  pinPayloadSchema,
  type HostActionAck,
  type HostIntent,
  type HostKickAck,
  type HostHelloAck,
  type SlideEventPayload,
  type ViewerHelloAck,
} from "@slide-solution/shared";
import { prisma } from "../../db";
import { endedSessionGraceMs } from "../../ended-grace";
import { getSlideHandler } from "../slide-handlers";
import {
  getOrLoadOpenRoomByPin,
  getOrLoadViewableRoomByPin,
  getRoom,
  roomName,
  type RoomRuntime,
} from "../store";
import { allow, data, hostUserIdFromSocket, socketIp, type Ack } from "./context";
import { buildState, emitResults } from "./broadcast-service";
import { applyIntent } from "./session-engine";
import { kickParticipant } from "./player-controller";

// Host- and viewer-facing socket handlers: hello handshakes, host intents
// (start/next/reveal/end), per-slide host actions and moderation (kick).

export async function handleHostHello(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<HostHelloAck>,
): Promise<void> {
  const parsed = pinPayloadSchema.safeParse(raw);
  if (!(await allow("hostHello", socketIp(socket)))) {
    cb?.({ ok: false, reason: "rate_limited" });
    return;
  }
  const room = parsed.success ? await getOrLoadOpenRoomByPin(parsed.data.pin) : undefined;
  if (!parsed.success || !room) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  const userId = await hostUserIdFromSocket(socket);
  if (!userId) {
    cb?.({ ok: false, reason: "unauthorized" });
    return;
  }
  if (room.ownerId !== userId) {
    cb?.({ ok: false, reason: "not_owner" });
    return;
  }
  if (getRoom(room.sessionId) !== room || room.status === "ended") {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  room.hostSocketIds.add(socket.id);
  socket.data = { role: "host", pin: room.pin, sessionId: room.sessionId };
  await socket.join(roomName(room.sessionId));
  cb?.({ ok: true, state: buildState(room) });
}

export async function handleViewerHello(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<ViewerHelloAck>,
): Promise<void> {
  const parsed = pinPayloadSchema.safeParse(raw);
  // Rate limited per IP, and a rate-limited attempt gets the SAME
  // "session_not_found" ack as an unknown PIN: the endpoint must not become
  // a PIN-enumeration oracle (player:join is limited per PIN + globally).
  if (!(await allow("viewerHello", socketIp(socket)))) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  const room = parsed.success ? await getOrLoadViewableRoomByPin(parsed.data.pin) : undefined;
  if (!parsed.success || !room || getRoom(room.sessionId) !== room) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  if (room.status === "ended") {
    const row = await prisma.gameSession.findUnique({
      where: { id: room.sessionId },
      select: { endedAt: true },
    });
    if (!isEndedSessionViewable(row?.endedAt?.getTime() ?? null, Date.now(), endedSessionGraceMs())) {
      cb?.({ ok: false, reason: "session_not_found" });
      return;
    }
  }
  socket.data = { role: "viewer", pin: room.pin, sessionId: room.sessionId };
  await socket.join(roomName(room.sessionId));
  cb?.({ ok: true, state: buildState(room) });
}

/**
 * Generic per-slide host action. The action is dispatched to the current
 * slide type's handler (slide-handlers/<type>.ts); the engine only executes
 * the returned outcome (slideState diff, slide:event broadcast, results
 * refresh). Adding an action to a slide type never touches the engine.
 */
export async function handleHostAction(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<HostActionAck>,
): Promise<void> {
  const parsed = hostActionPayloadSchema.safeParse(raw);
  const d = data(socket);
  const room = d.sessionId ? getRoom(d.sessionId) : undefined;
  if (!parsed.success || !room) {
    cb?.({ ok: false, reason: parsed.success ? "session_not_found" : "invalid" });
    return;
  }
  if (d.role !== "host" || !room.hostSocketIds.has(socket.id)) {
    cb?.({ ok: false, reason: "forbidden" });
    return;
  }
  const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  const handler = slide ? getSlideHandler(slide.type) : undefined;
  const action = slide && handler?.hostActions?.[parsed.data.action];
  if (!slide || !action) {
    cb?.({ ok: false, reason: "wrong_slide" });
    return;
  }
  const outcome = await action(parsed.data.payload, {
    io,
    socket,
    room,
    slide,
    payload: parsed.data.payload,
  });
  if (!outcome.ok) {
    cb?.({ ok: false, reason: outcome.reason ?? "rejected" });
    return;
  }
  if (outcome.slideState) {
    room.slideState = { ...room.slideState, ...outcome.slideState };
    io.to(roomName(room.sessionId)).emit(SOCKET_EVENTS.STATE_DIFF, {
      slideState: { ...room.slideState },
      serverNow: Date.now(),
    });
  }
  const event: SlideEventPayload | undefined = outcome.event
    ? { slideId: slide.id, name: outcome.event.name, data: outcome.event.data }
    : undefined;
  if (event) {
    io.to(roomName(room.sessionId)).emit(SOCKET_EVENTS.SLIDE_EVENT, event);
  }
  if (outcome.refreshResults && room.slideIndex !== null) {
    await emitResults(io, room, room.slideIndex);
  }
  cb?.({ ok: true, event });
}

export async function handleHostIntent(
  io: Server,
  socket: Socket,
  intent: HostIntent,
  cb?: Ack<{ ok: boolean; reason?: string }>,
): Promise<void> {
  const d = data(socket);
  const room = d.sessionId ? getRoom(d.sessionId) : undefined;
  if (!room) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  if (d.role !== "host" || !room.hostSocketIds.has(socket.id)) {
    cb?.({ ok: false, reason: "forbidden" });
    return;
  }
  // Only the server timer and answer service may close a question. Check
  // inside the room queue so a second Next cannot skip an open quiz.
  const ok = await applyIntent(io, room, intent, () => {
    if (intent === "lock" || intent === "tick") return false;
    if (intent === "reveal") return room.phase === "locked";
    if (intent === "next" && room.phase === "show" && room.slideIndex !== null) {
      // A quiz-category question stays open until the full roster answered or
      // the timer ran out: Next cannot skip it while voting is open.
      return !isQuizCategory(room.slides[room.slideIndex]?.type ?? "");
    }
    return true;
  });
  cb?.(ok ? { ok: true } : { ok: false, reason: "invalid_transition" });
}

/** Shared guard for host moderation events: only the room's host socket may act. */
function hostModerationGuard(
  socket: Socket,
  raw: unknown,
  schema: typeof hostKickPayloadSchema,
): { room?: RoomRuntime; participantId?: string; error?: "invalid" | "session_not_found" | "forbidden" } {
  const parsed = schema.safeParse(raw);
  const d = data(socket);
  const room = d.sessionId ? getRoom(d.sessionId) : undefined;
  if (!parsed.success || !room) {
    return { error: parsed.success ? "session_not_found" : "invalid" };
  }
  if (d.role !== "host" || !room.hostSocketIds.has(socket.id)) {
    return { error: "forbidden" };
  }
  return { room, participantId: parsed.data.participantId };
}

/**
 * Host moderation: kick marks the participant as kicked — purely cosmetic
 * from the data point of view: they stay in the session record (roster, score,
 * answers, CSV) and may rejoin, which clears the mark. Only the host socket
 * of the room may kick (same check as host intents).
 */
export async function handleHostKick(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<HostKickAck>,
): Promise<void> {
  const g = hostModerationGuard(socket, raw, hostKickPayloadSchema);
  if (g.error || !g.room || !g.participantId) {
    cb?.({ ok: false, reason: g.error ?? "invalid" });
    return;
  }
  const kicked = await kickParticipant(io, g.room, g.participantId);
  if (!kicked) {
    cb?.({ ok: false, reason: "not_found" });
    return;
  }
  cb?.({ ok: true });
}
