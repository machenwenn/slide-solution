import { randomUUID } from "node:crypto";
import type { Server, Socket } from "socket.io";
import { Prisma } from "@prisma/client";
import {
  SOCKET_EVENTS,
  answerPayloadSchema,
  applyHostIntent,
  canAcceptAnswer,
  computeQuizReveal,
  joinPayloadSchema,
  maskSlideData,
  pinPayloadSchema,
  reconnectPayloadSchema,
  slideDefinitions,
  type Effect,
  type HostIntent,
  type JoinAck,
  type AnswerAck,
  type HostHelloAck,
  type ViewerHelloAck,
  type PlayerSnapshot,
  type PublicSlide,
  type QuizPlayerPayload,
  type QuizSlideData,
  type SessionState,
  type SlideTypeName,
} from "@slide-solution/shared";
import { prisma } from "../db";
import { getSessionSecret } from "../session";
import { SESSION_COOKIE, verifySessionToken } from "../session-token";
import { getOrLoadRoom, getRoom, removeRoom, roomName, type RoomParticipant, type RoomRuntime } from "./store";

// Realtime engine: the only writer of room state (ADR 0004). Sockets emit
// intents; the pure machine in @slide-solution/shared decides transitions;
// this module executes the effects (broadcasts, Postgres, timers).

interface SocketData {
  role?: "host" | "player" | "viewer";
  pin?: string;
  participantId?: string;
}

function data(socket: Socket): SocketData {
  return socket.data as SocketData;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

async function hostUserIdFromSocket(socket: Socket): Promise<string | null> {
  const token = parseCookies(socket.handshake.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;
  let session: { userId: string } | null = null;
  try {
    session = verifySessionToken(token, getSessionSecret());
  } catch {
    return null;
  }
  if (!session) return null;
  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { id: true },
  });
  return user?.id ?? null;
}

function listParticipants(room: RoomRuntime) {
  return [...room.participants.values()].map((p) => ({
    id: p.id,
    displayName: p.displayName,
  }));
}

/** Broadcasts the full current state to everyone in the room. */
function broadcastState(io: Server, room: RoomRuntime): void {
  io.to(roomName(room.pin)).emit(SOCKET_EVENTS.STATE, buildState(room));
}

/** Membership change: lobby_update + full state so every screen stays live. */
function broadcastMembership(io: Server, room: RoomRuntime): void {
  io.to(roomName(room.pin)).emit(SOCKET_EVENTS.LOBBY_UPDATE, {
    participants: listParticipants(room),
  });
  broadcastState(io, room);
}

function publicSlide(room: RoomRuntime, index: number): PublicSlide | null {
  const s = room.slides[index];
  if (!s) return null;
  return {
    id: s.id,
    position: s.position,
    type: s.type,
    title: s.data.title,
    timerSeconds: s.timerSeconds,
    imageUrl: s.imageUrl,
    data: maskSlideData(s.data, room.phase),
  };
}

export function buildState(room: RoomRuntime): SessionState {
  return {
    pin: room.pin,
    status: room.status,
    phase: room.phase,
    serverNow: Date.now(),
    phaseEndsAt: room.phaseEndsAt,
    slideIndex: room.slideIndex,
    slidesCount: room.slides.length,
    slide: room.slideIndex === null ? null : publicSlide(room, room.slideIndex),
    participants: listParticipants(room),
  };
}

export function buildPlayerSnapshot(
  room: RoomRuntime,
  participantId: string,
): PlayerSnapshot {
  const p = room.participants.get(participantId);
  let answeredSlideId: string | null = null;
  if (p) {
    for (const [slideId, m] of room.answers) {
      if (m.has(p.id)) {
        answeredSlideId = slideId;
        break;
      }
    }
  }
  return {
    ...buildState(room),
    self: {
      participantId,
      score: p?.score ?? 0,
      answeredSlideId,
    },
  };
}

// ---- effects ----

async function executeEffect(io: Server, room: RoomRuntime, effect: Effect): Promise<void> {
  const roomId = roomName(room.pin);
  switch (effect.type) {
    case "persist":
      await prisma.gameSession.update({
        where: { id: room.sessionId },
        data: {
          status: room.status,
          phase: room.phase,
          currentSlideIndex: room.slideIndex,
          ...(room.startedAt ? { startedAt: new Date(room.startedAt) } : {}),
          ...(room.status === "ended" ? { endedAt: new Date() } : {}),
        },
      });
      break;
    case "state":
      broadcastState(io, room);
      break;
    case "results":
      await emitResults(io, room, effect.slideIndex);
      break;
    case "leaderboard":
      await emitLeaderboard(io, room);
      break;
    case "podium":
      await emitPodium(io, room);
      break;
    case "timer": {
      if (room.timerHandle) clearTimeout(room.timerHandle);
      const delay = Math.max(0, effect.endsAt - Date.now());
      room.timerHandle = setTimeout(() => {
        void applyIntent(io, room, "tick");
      }, delay);
      break;
    }
    case "timer_clear":
      if (room.timerHandle) clearTimeout(room.timerHandle);
      room.timerHandle = null;
      break;
    case "session_ended":
      removeRoom(room.pin);
      break;
  }
}

async function emitResults(io: Server, room: RoomRuntime, slideIndex: number): Promise<void> {
  const roomId = roomName(room.pin);
  const slide = room.slides[slideIndex];
  if (!slide) return;
  if (slide.type !== "quiz") {
    io.to(roomId).emit(SOCKET_EVENTS.RESULTS, {
      slideId: slide.id,
      aggregate: { type: "content" },
    });
    return;
  }
  const quizData = slide.data as QuizSlideData;
  const answerMap = room.answers.get(slide.id) ?? new Map();
  const records = [...answerMap.entries()].map(([participantId, a]) => ({
    participantId,
    optionIndex: (a.payload as QuizPlayerPayload).optionIndex,
    receivedAt: a.receivedAt,
  }));
  const reveal = computeQuizReveal({
    answers: records,
    data: quizData,
    slideShownAt: room.slideShownAt ?? Date.now(),
    timerSeconds: slide.timerSeconds,
  });
  await prisma.$transaction([
    ...records.map((r) =>
      prisma.answer.update({
        where: { participantId_slideId: { participantId: r.participantId, slideId: slide.id } },
        data: { points: reveal.points[r.participantId] ?? 0 },
      }),
    ),
    ...Object.entries(reveal.points).map(([participantId, pts]) =>
      prisma.participant.update({
        where: { id: participantId },
        data: { score: { increment: pts } },
      }),
    ),
  ]);
  for (const [participantId, pts] of Object.entries(reveal.points)) {
    const p = room.participants.get(participantId);
    if (p) p.score += pts;
  }
  io.to(roomId).emit(SOCKET_EVENTS.RESULTS, {
    slideId: slide.id,
    aggregate: reveal.aggregate,
  });
}

async function emitLeaderboard(io: Server, room: RoomRuntime): Promise<void> {
  const entries = [...room.participants.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map((p, i) => ({
      rank: i + 1,
      participantId: p.id,
      displayName: p.displayName,
      score: p.score,
    }));
  io.to(roomName(room.pin)).emit(SOCKET_EVENTS.LEADERBOARD, { entries });
}

async function emitPodium(io: Server, room: RoomRuntime): Promise<void> {
  const top = [...room.participants.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((p, i) => ({
      rank: i + 1,
      participantId: p.id,
      displayName: p.displayName,
      score: p.score,
    }));
  io.to(roomName(room.pin)).emit(SOCKET_EVENTS.PODIUM, { top });
}

/** Applies a host intent to a room and executes the resulting effects. */
export async function applyIntent(
  io: Server,
  room: RoomRuntime,
  intent: HostIntent,
): Promise<boolean> {
  const result = applyHostIntent(room, intent, Date.now());
  if (!result.ok) return false;
  room.phase = result.state.phase;
  room.status = result.state.status;
  room.slideIndex = result.state.slideIndex;
  room.phaseEndsAt = result.state.phaseEndsAt;
  room.serverNow = result.state.serverNow;
  if (result.state.phase === "show") room.slideShownAt = Date.now();
  if (intent === "start" && !room.startedAt) room.startedAt = Date.now();
  for (const effect of result.effects) {
    await executeEffect(io, room, effect);
  }
  return true;
}

// ---- socket handlers ----

type Ack<T> = (response: T) => void;

export async function handleHostHello(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<HostHelloAck>,
): Promise<void> {
  const parsed = pinPayloadSchema.safeParse(raw);
  const room = parsed.success ? await getOrLoadRoom(parsed.data.pin) : undefined;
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
  room.hostSocketId = socket.id;
  socket.data = { role: "host", pin: room.pin };
  await socket.join(roomName(room.pin));
  cb?.({ ok: true, state: buildState(room) });
}

export async function handleViewerHello(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<ViewerHelloAck>,
): Promise<void> {
  const parsed = pinPayloadSchema.safeParse(raw);
  const room = parsed.success ? await getOrLoadRoom(parsed.data.pin) : undefined;
  if (!parsed.success || !room || room.status === "ended") {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  socket.data = { role: "viewer", pin: room.pin };
  await socket.join(roomName(room.pin));
  cb?.({ ok: true, state: buildState(room) });
}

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
  const room = getRoom(parsed.data.pin);
  if (!room || room.status === "ended") {
    cb?.({ ok: false, reason: "session_not_found" });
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
    socketId: socket.id,
  };
  room.participants.set(participant.id, rp);
  socket.data = { role: "player", pin: room.pin, participantId: participant.id };
  await socket.join(roomName(room.pin));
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
  const participant = await prisma.participant.findUnique({
    where: { reconnectToken: parsed.data.reconnectToken },
    include: { session: true },
  });
  if (!participant || participant.session.status === "ended") {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  const room = await getOrLoadRoom(participant.session.pin);
  if (!room) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  const existing = room.participants.get(participant.id);
  if (existing) {
    existing.socketId = socket.id;
  } else {
    room.participants.set(participant.id, {
      id: participant.id,
      displayName: participant.displayName,
      score: participant.score,
      reconnectToken: participant.reconnectToken,
      socketId: socket.id,
    });
  }
  socket.data = {
    role: "player",
    pin: room.pin,
    participantId: participant.id,
  };
  await socket.join(roomName(room.pin));
  await prisma.participant.update({
    where: { id: participant.id },
    data: { lastSeenAt: new Date() },
  });
  broadcastState(io, room);
  cb?.({
    ok: true,
    participantId: participant.id,
    reconnectToken: participant.reconnectToken,
    state: buildPlayerSnapshot(room, participant.id),
  });
}

export async function handleAnswer(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<AnswerAck>,
): Promise<void> {
  const parsed = answerPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    cb?.({ ok: false, reason: "invalid" });
    return;
  }
  const d = data(socket);
  const room = d.pin ? getRoom(d.pin) : undefined;
  if (!room || d.role !== "player" || !d.participantId) {
    cb?.({ ok: false, reason: "not_joined" });
    return;
  }
  if (!canAcceptAnswer(room, parsed.data.slideId)) {
    cb?.({ ok: false, reason: room.phase !== "show" ? "locked" : "wrong_slide" });
    return;
  }
  const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  if (!slide) {
    cb?.({ ok: false, reason: "wrong_slide" });
    return;
  }
  const def = slideDefinitions[slide.type as SlideTypeName];
  if (!def.playerPayloadSchema) {
    cb?.({ ok: false, reason: "invalid" });
    return;
  }
  const payloadParsed = def.playerPayloadSchema.safeParse(parsed.data.payload);
  if (!payloadParsed.success) {
    cb?.({ ok: false, reason: "invalid" });
    return;
  }
  const existing = room.answers.get(slide.id)?.get(d.participantId);
  // Quiz: one answer per slide per player, no replace. Poll/text slides will
  // allow replace-before-reveal in sprint 3.
  if (existing) {
    cb?.({ ok: false, reason: "duplicate" });
    return;
  }
  const receivedAt = Date.now();
  await prisma.answer.create({
    data: {
      participantId: d.participantId,
      slideId: slide.id,
      payload: payloadParsed.data as Prisma.InputJsonValue,
      receivedAt: new Date(receivedAt),
    },
  });
  let m = room.answers.get(slide.id);
  if (!m) {
    m = new Map();
    room.answers.set(slide.id, m);
  }
  m.set(d.participantId, { payload: payloadParsed.data, receivedAt });
  await prisma.participant.update({
    where: { id: d.participantId },
    data: { lastSeenAt: new Date() },
  });
  cb?.({ ok: true });
}

export async function handleHostIntent(
  io: Server,
  socket: Socket,
  intent: HostIntent,
  cb?: Ack<{ ok: boolean; reason?: string }>,
): Promise<void> {
  const d = data(socket);
  const room = d.pin ? getRoom(d.pin) : undefined;
  if (!room) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  if (d.role !== "host" || room.hostSocketId !== socket.id) {
    cb?.({ ok: false, reason: "forbidden" });
    return;
  }
  const ok = await applyIntent(io, room, intent);
  cb?.(ok ? { ok: true } : { ok: false, reason: "invalid_transition" });
}

export async function handleLeave(
  io: Server,
  socket: Socket,
  cb?: Ack<{ ok: true }>,
): Promise<void> {
  const d = data(socket);
  const room = d.pin ? getRoom(d.pin) : undefined;
  if (room && d.role === "player" && d.participantId) {
    room.participants.delete(d.participantId);
    for (const m of room.answers.values()) m.delete(d.participantId);
    await prisma.participant.delete({ where: { id: d.participantId } }).catch(() => {});
    broadcastMembership(io, room);
  }
  cb?.({ ok: true });
}

export function handleDisconnect(io: Server, socket: Socket): void {
  const d = data(socket);
  if (!d.pin) return;
  const room = getRoom(d.pin);
  if (!room) return;
  if (d.role === "player" && d.participantId) {
    const p = room.participants.get(d.participantId);
    if (p && p.socketId === socket.id) p.socketId = null;
    void prisma.participant
      .update({ where: { id: d.participantId }, data: { lastSeenAt: new Date() } })
      .catch(() => {});
  }
  if (d.role === "host" && room.hostSocketId === socket.id) {
    room.hostSocketId = null;
  }
}
