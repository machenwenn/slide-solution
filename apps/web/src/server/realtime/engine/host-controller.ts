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
import { registerHostSocket } from "../host-sessions";
import { getSlideHandler } from "../slide-handlers";
import {
  enqueue,
  getOrLoadOpenRoomByPin,
  getOrLoadViewableRoomByPin,
  getRoom,
  roomName,
  type RoomRuntime,
} from "../store";
import { allow, data, hostIdentityFromSocket, socketIp, type Ack } from "./context";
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
  const identity = await hostIdentityFromSocket(socket);
  if (!identity) {
    cb?.({ ok: false, reason: "unauthorized" });
    return;
  }
  if (room.ownerId !== identity.userId) {
    cb?.({ ok: false, reason: "not_owner" });
    return;
  }
  if (getRoom(room.sessionId) !== room || room.status === "ended") {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  socket.data = {
    role: "host",
    pin: room.pin,
    sessionId: room.sessionId,
    userId: identity.userId,
    authVersion: identity.authVersion,
  };
  registerHostSocket(socket, room, identity);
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

type HostAccessError = "session_not_found" | "forbidden";
type SlidePosition = {
  phase: RoomRuntime["phase"];
  slideIndex: number | null;
  slideId: string | null;
};

function hostAccessError(socket: Socket, room: RoomRuntime): HostAccessError | null {
  const d = data(socket);
  if (getRoom(room.sessionId) !== room || d.sessionId !== room.sessionId) {
    return "session_not_found";
  }
  if (
    d.role !== "host" ||
    d.userId !== room.ownerId ||
    typeof d.authVersion !== "number" ||
    !room.hostSocketIds.has(socket.id)
  ) {
    return "forbidden";
  }
  return null;
}

function captureSlidePosition(room: RoomRuntime): SlidePosition {
  const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  return { phase: room.phase, slideIndex: room.slideIndex, slideId: slide?.id ?? null };
}

function isSameSlidePosition(room: RoomRuntime, expected: SlidePosition): boolean {
  const current = captureSlidePosition(room);
  return current.phase === expected.phase &&
    current.slideIndex === expected.slideIndex &&
    current.slideId === expected.slideId;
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
  const accessError = hostAccessError(socket, room);
  if (accessError) {
    cb?.({ ok: false, reason: accessError });
    return;
  }
  const expected = captureSlidePosition(room);
  const result = await enqueue(room, async (): Promise<HostActionAck> => {
    const currentAccessError = hostAccessError(socket, room);
    if (currentAccessError) return { ok: false, reason: currentAccessError };
    if (!isSameSlidePosition(room, expected)) return { ok: false, reason: "wrong_slide" };
    const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
    const handler = slide ? getSlideHandler(slide.type) : undefined;
    const action = slide && handler?.hostActions?.[parsed.data.action];
    if (!slide || !action) return { ok: false, reason: "wrong_slide" };
    try {
      const outcome = await action(parsed.data.payload, {
        io,
        socket,
        room,
        slide,
        payload: parsed.data.payload,
      });
      if (!outcome.ok) return { ok: false, reason: outcome.reason ?? "rejected" };
      const pendingAccessError = hostAccessError(socket, room);
      if (pendingAccessError) return { ok: false, reason: pendingAccessError };
      if (!isSameSlidePosition(room, expected)) return { ok: false, reason: "wrong_slide" };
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
      return { ok: true, event };
    } catch (error) {
      console.error("Host action failed", error);
      return { ok: false, reason: "action_failed" };
    }
  });
  cb?.(result);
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
  const accessError = hostAccessError(socket, room);
  if (accessError) {
    cb?.({ ok: false, reason: accessError });
    return;
  }
  const expected = captureSlidePosition(room);
  let ok = false;
  try {
    ok = await applyIntent(io, room, intent, () => {
      if (hostAccessError(socket, room) || !isSameSlidePosition(room, expected)) return false;
      if (intent === "lock" || intent === "tick") return false;
      if (intent === "reveal") return room.phase === "locked";
      if (intent === "next" && room.phase === "show" && room.slideIndex !== null) {
        return !isQuizCategory(room.slides[room.slideIndex]?.type ?? "");
      }
      return true;
    });
  } catch (error) {
    console.error("Host intent failed", error);
  }
  if (!ok) {
    const currentAccessError = hostAccessError(socket, room);
    cb?.({ ok: false, reason: currentAccessError ?? "invalid_transition" });
    return;
  }
  cb?.({ ok: true });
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
  const accessError = hostAccessError(socket, room);
  if (accessError) return { error: accessError };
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
