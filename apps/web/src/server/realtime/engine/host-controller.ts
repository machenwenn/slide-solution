import { createHash } from "node:crypto";
import type { Server, Socket } from "socket.io";
import {
  SOCKET_EVENTS,
  hostActionPayloadSchema,
  hostCommandPayloadSchema,
  hostNavigationPayloadSchema,
  isEndedSessionViewable,
  isQuizCategory,
  pinPayloadSchema,
  type HostCommandAck,
  type HostCommandPayload,
  type HostHelloAck,
  type HostIntent,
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
import {
  findSessionCommand,
  persistRoomProgress,
  updateSlideProgress,
} from "./persistence-service";
import { applyCommand, type IntentCommand } from "./session-engine";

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
  navigationRevision: number;
  navigationMode: RoomRuntime["navigationMode"];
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
  return {
    phase: room.phase,
    slideIndex: room.slideIndex,
    slideId: slide?.id ?? null,
    navigationRevision: room.navigationRevision,
    navigationMode: room.navigationMode,
  };
}

function isSameSlidePosition(room: RoomRuntime, expected: SlidePosition): boolean {
  const current = captureSlidePosition(room);
  return current.phase === expected.phase &&
    current.slideIndex === expected.slideIndex &&
    current.slideId === expected.slideId &&
    current.navigationRevision === expected.navigationRevision &&
    current.navigationMode === expected.navigationMode;
}

function canonicalJson(value: unknown): string {
  if (value === undefined || value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
  return `{${entries.join(",")}}`;
}

function intentCommand(payload: HostCommandPayload, body: unknown): IntentCommand {
  return {
    commandId: payload.commandId,
    navigationRevision: payload.navigationRevision,
    payloadHash: createHash("sha256")
      .update(canonicalJson({ navigationRevision: payload.navigationRevision, body }))
      .digest("hex"),
  };
}

export function canNavigate(room: RoomRuntime, intent: HostIntent): boolean {
  if (room.navigationMode === "review") return true;
  const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  if (!slide || !isQuizCategory(slide.type) || room.phase !== "show") return true;
  if (intent !== "next" || slide.timerSeconds !== null) return false;
  const answeredCount = Number(room.slideState.answeredCount ?? room.answers.get(slide.id)?.size ?? 0);
  return answeredCount === 0;
}

async function executeHostIntent(
  io: Server,
  socket: Socket,
  intent: HostIntent,
  payload: HostCommandPayload,
  body: unknown,
  cb?: Ack<HostCommandAck>,
  targetSlideId?: string,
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
  const command = intentCommand(payload, body);
  try {
    const result = await applyCommand(io, room, intent, command, () => {
      if (hostAccessError(socket, room) || !isSameSlidePosition(room, expected)) return false;
      if (intent === "lock" || intent === "tick") return false;
      if (intent === "reveal") {
        return room.navigationMode === "live" && room.phase === "locked";
      }
      if (
        (intent === "next" || intent === "previous" || intent === "goto") &&
        !canNavigate(room, intent)
      ) {
        return "invalid_transition";
      }
      return true;
    }, targetSlideId);
    if (!result.ok) {
      const currentAccessError = hostAccessError(socket, room);
      cb?.({ ok: false, reason: currentAccessError ?? result.reason ?? "invalid_transition" });
      return;
    }
    cb?.({
      ok: true,
      duplicate: result.duplicate,
      navigationRevision: room.navigationRevision,
    });
  } catch (error) {
    console.error("Host intent failed", error);
    cb?.({ ok: false, reason: "invalid_transition" });
  }
}

export async function handleHostIntent(
  io: Server,
  socket: Socket,
  intent: HostIntent,
  raw: unknown,
  cb?: Ack<HostCommandAck>,
): Promise<void> {
  const parsed = hostCommandPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    cb?.({ ok: false, reason: "invalid" });
    return;
  }
  await executeHostIntent(io, socket, intent, parsed.data, { intent }, cb);
}

export async function handleHostNavigation(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<HostCommandAck>,
): Promise<void> {
  const parsed = hostNavigationPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    cb?.({ ok: false, reason: "invalid" });
    return;
  }
  const target = parsed.data.target;
  const intent: HostIntent = target.kind === "slide" ? "goto" : target.kind;
  await executeHostIntent(
    io,
    socket,
    intent,
    parsed.data,
    { intent, target },
    cb,
    target.kind === "slide" ? target.slideId : undefined,
  );
}

export async function handleHostAction(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<HostCommandAck>,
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
  const command = intentCommand(parsed.data, {
    action: parsed.data.action,
    payload: parsed.data.payload,
  });
  const result = await enqueue(room, async (): Promise<HostCommandAck> => {
    const currentAccessError = hostAccessError(socket, room);
    if (currentAccessError) return { ok: false, reason: currentAccessError };
    if (!isSameSlidePosition(room, expected)) return { ok: false, reason: "stale_revision" };
    if (room.navigationMode !== "live") return { ok: false, reason: "read_only" };
    const existing = await findSessionCommand(room, command.commandId);
    if (existing) {
      return existing.payloadHash === command.payloadHash
        ? { ok: true, duplicate: true, navigationRevision: room.navigationRevision }
        : { ok: false, reason: "invalid" };
    }
    if (room.navigationRevision !== command.navigationRevision) {
      return { ok: false, reason: "stale_revision" };
    }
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
      if (!isSameSlidePosition(room, expected)) return { ok: false, reason: "stale_revision" };
      if (outcome.slideState) room.slideState = { ...room.slideState, ...outcome.slideState };
      const event: SlideEventPayload | undefined = outcome.event
        ? {
            slideId: slide.id,
            name: outcome.event.name,
            data: outcome.event.data,
            navigationRevision: room.navigationRevision,
          }
        : undefined;
      updateSlideProgress(room, slide.id, (progress) => ({
        ...progress,
        slideState: { ...room.slideState },
        slideEvent: event
          ? { ...event, navigationRevision: room.navigationRevision }
          : progress.slideEvent,
      }));
      await persistRoomProgress(room, command);
      if (outcome.slideState) {
        io.to(roomName(room.sessionId)).emit(SOCKET_EVENTS.STATE_DIFF, {
          slideState: { ...room.slideState },
          navigationRevision: room.navigationRevision,
          navigationMode: room.navigationMode,
          serverNow: Date.now(),
        });
      }
      if (event) io.to(roomName(room.sessionId)).emit(SOCKET_EVENTS.SLIDE_EVENT, event);
      if (outcome.refreshResults && room.slideIndex !== null) {
        await emitResults(io, room, room.slideIndex, undefined, undefined, true);
      }
      return { ok: true, event, navigationRevision: room.navigationRevision };
    } catch (error) {
      console.error("Host action failed", error);
      return { ok: false, reason: "action_failed" };
    }
  });
  cb?.(result);
}
