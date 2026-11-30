import { randomInt, randomUUID } from "node:crypto";
import type { Server, Socket } from "socket.io";
import { Prisma } from "@prisma/client";
import {
  SOCKET_EVENTS,
  aggregateOpenText,
  aggregatePoll,
  aggregateWordCloud,
  answerPayloadSchema,
  applyHostIntent,
  canAcceptAnswer,
  computeQuizReveal,
  highlightPayloadSchema,
  joinPayloadSchema,
  maskSlideData,
  pickSpinnerWinner,
  pinPayloadSchema,
  reconnectPayloadSchema,
  slideDefinitions,
  spinRemovePayloadSchema,
  type Effect,
  type HostIntent,
  type JoinAck,
  type AnswerAck,
  type HostHelloAck,
  type ViewerHelloAck,
  type PlayerSnapshot,
  type PublicSlide,
  type OpenTextAnswerView,
  type OpenTextPlayerPayload,
  type PollPlayerPayload,
  type PollSlideData,
  type QuizPlayerPayload,
  type QuizSlideData,
  type SessionState,
  type SlideTypeName,
  type WordCloudPlayerPayload,
  type SpinAck,
  type SpinRemoveAck,
  type SpinResultPayload,
} from "@slide-solution/shared";
import { prisma } from "../db";
import { getRateLimiter, RATE_LIMITS } from "../rate-limit";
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

function socketIp(socket: Socket): string {
  const xff = socket.handshake.headers["x-forwarded-for"];
  const raw = Array.isArray(xff) ? xff[0] : xff;
  if (raw) return raw.split(",")[0]?.trim() ?? "unknown";
  return socket.handshake.address ?? "unknown";
}

/** Fixed-window rate limit; returns true when the hit is allowed. */
async function allow(scope: keyof typeof RATE_LIMITS, key: string): Promise<boolean> {
  const limiter = await getRateLimiter();
  const budget = RATE_LIMITS[scope];
  const rl = await limiter.check(scope, key, budget.limit, budget.windowMs);
  return rl.allowed;
}

function listParticipants(room: RoomRuntime) {
  return [...room.participants.values()].map((p) => ({
    id: p.id,
    displayName: p.displayName,
  }));
}

/**
 * Broadcasts the full current state to the room. Player sockets receive a
 * personalized snapshot (with their own `self`: score, answeredSlideId);
 * host/projector sockets receive the generic state.
 */
function broadcastState(io: Server, room: RoomRuntime): void {
  const base = buildState(room);
  const playerSocketIds = [...room.participants.values()]
    .map((p) => p.socketId)
    .filter((id): id is string => id !== null);
  io.to(roomName(room.pin)).except(playerSocketIds).emit(SOCKET_EVENTS.STATE, base);
  for (const p of room.participants.values()) {
    if (p.socketId) {
      io.to(p.socketId).emit(SOCKET_EVENTS.STATE, buildPlayerSnapshot(room, p.id));
    }
  }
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
  // answeredSlideId refers to the *current* slide only: it tells the player
  // UI whether they already answered the slide on screen (fresh per slide).
  const current = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  const answeredSlideId =
    current && p && room.answers.get(current.id)?.has(p.id) ? current.id : null;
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
  const answerMap = room.answers.get(slide.id) ?? new Map();
  const records = [...answerMap.entries()].map(([participantId, a]) => ({
    participantId,
    payload: a.payload,
    receivedAt: a.receivedAt,
  }));

  if (slide.type === "quiz") {
    const quizData = slide.data as QuizSlideData;
    const quizRecords = records.map((r) => ({
      participantId: r.participantId,
      optionIndex: (r.payload as QuizPlayerPayload).optionIndex,
      receivedAt: r.receivedAt,
    }));
    const reveal = computeQuizReveal({
      answers: quizRecords,
      data: quizData,
      slideShownAt: room.slideShownAt ?? Date.now(),
      timerSeconds: slide.timerSeconds,
    });
    await prisma.$transaction([
      ...quizRecords.map((r) =>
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
    return;
  }

  if (slide.type === "poll") {
    const data = slide.data as PollSlideData;
    const aggregate = aggregatePoll(
      records.map((r) => r.payload as PollPlayerPayload),
      data,
    );
    io.to(roomId).emit(SOCKET_EVENTS.RESULTS, { slideId: slide.id, aggregate });
    return;
  }

  if (slide.type === "wordcloud") {
    const aggregate = aggregateWordCloud(
      records.map((r) => r.payload as WordCloudPlayerPayload),
    );
    io.to(roomId).emit(SOCKET_EVENTS.RESULTS, { slideId: slide.id, aggregate });
    return;
  }

  if (slide.type === "opentext") {
    const rows = await prisma.answer.findMany({
      where: { slideId: slide.id },
      include: { participant: { select: { displayName: true } } },
      orderBy: { receivedAt: "desc" },
      take: 100,
    });
    const answers: OpenTextAnswerView[] = rows.map((row) => ({
      id: row.id,
      displayName: row.participant.displayName,
      text: (row.payload as OpenTextPlayerPayload).text,
      receivedAt: row.receivedAt.getTime(),
      highlighted: room.highlightedAnswerId === row.id,
    }));
    const aggregate = aggregateOpenText(
      records.map((r) => r.payload as OpenTextPlayerPayload),
    );
    io.to(roomId).emit(SOCKET_EVENTS.RESULTS, { slideId: slide.id, aggregate, answers });
    return;
  }

  if (slide.type === "spinner") {
    io.to(roomId).emit(SOCKET_EVENTS.RESULTS, {
      slideId: slide.id,
      aggregate: { type: "spinner" },
    });
    return;
  }

  io.to(roomId).emit(SOCKET_EVENTS.RESULTS, {
    slideId: slide.id,
    aggregate: { type: "content" },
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
  if (result.state.slideIndex !== room.slideIndex) {
    // Per-slide transient state resets when the slide changes.
    room.spinnerExcluded.clear();
  }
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
  if (!(await allow("hostHello", socketIp(socket)))) {
    cb?.({ ok: false, reason: "rate_limited" });
    return;
  }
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
  if (!(await allow("join", socketIp(socket)))) {
    cb?.({ ok: false, reason: "rate_limited" });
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
  if (!(await allow("rejoin", socketIp(socket)))) {
    cb?.({ ok: false, reason: "rate_limited" });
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
  if (!(await allow("answer", `${d.pin}:${d.participantId}`))) {
    cb?.({ ok: false, reason: "rate_limited" });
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
  // Quiz: one answer per slide per player, no replace. Poll / wordcloud /
  // opentext: the answer may be replaced while the slide is in "show".
  const replaceable = slide.type !== "quiz" && slide.type !== "content";
  if (existing && !replaceable) {
    cb?.({ ok: false, reason: "duplicate" });
    return;
  }
  const receivedAt = Date.now();
  if (existing) {
    await prisma.answer.update({
      where: { participantId_slideId: { participantId: d.participantId, slideId: slide.id } },
      data: {
        payload: payloadParsed.data as Prisma.InputJsonValue,
        receivedAt: new Date(receivedAt),
      },
    });
  } else {
    await prisma.answer.create({
      data: {
        participantId: d.participantId,
        slideId: slide.id,
        payload: payloadParsed.data as Prisma.InputJsonValue,
        receivedAt: new Date(receivedAt),
      },
    });
  }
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
  // Poll / wordcloud / opentext aggregates grow live: broadcast on each answer.
  if (slide.type !== "quiz" && slide.type !== "content" && room.slideIndex !== null) {
    await emitResults(io, room, room.slideIndex);
  }
  cb?.({ ok: true });
}

export async function handleHighlight(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<{ ok: boolean; reason?: string }>,
): Promise<void> {
  const parsed = highlightPayloadSchema.safeParse(raw);
  const d = data(socket);
  const room = d.pin ? getRoom(d.pin) : undefined;
  if (!parsed.success || !room || d.role !== "host" || room.hostSocketId !== socket.id) {
    cb?.({ ok: false, reason: "forbidden" });
    return;
  }
  room.highlightedAnswerId = parsed.data.answerId;
  io.to(roomName(room.pin)).emit(SOCKET_EVENTS.STATE_DIFF, {
    highlightedAnswerId: parsed.data.answerId,
    serverNow: Date.now(),
  });
  // Re-emit results so the open-text wall shows the highlight immediately.
  if (room.slideIndex !== null) {
    await emitResults(io, room, room.slideIndex);
  }
  cb?.({ ok: true });
}

function buildSpinResult(room: RoomRuntime, winnerId: string): SpinResultPayload {
  const winner = room.participants.get(winnerId);
  const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  return {
    slideId: slide?.id ?? "",
    winnerId,
    winnerName: winner?.displayName ?? "",
    eligibleIds: [...room.participants.values()]
      .filter((p) => !room.spinnerExcluded.has(p.id))
      .map((p) => p.id),
    excludedIds: [...room.spinnerExcluded],
    spunAt: Date.now(),
  };
}

/**
 * Spinner wheel: the server draws the winner uniformly at random among the
 * participants not yet excluded on this slide; clients only animate.
 */
export async function handleSpin(
  io: Server,
  socket: Socket,
  cb?: Ack<SpinAck>,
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
  const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  if (room.phase !== "show" || !slide || slide.type !== "spinner") {
    cb?.({ ok: false, reason: "wrong_slide" });
    return;
  }
  const eligible = [...room.participants.values()].filter(
    (p) => !room.spinnerExcluded.has(p.id),
  );
  const winnerId = pickSpinnerWinner(
    eligible.map((p) => p.id),
    (min, max) => randomInt(min, max),
  );
  if (!winnerId) {
    cb?.({ ok: false, reason: "no_eligible" });
    return;
  }
  const result = buildSpinResult(room, winnerId);
  io.to(roomName(room.pin)).emit(SOCKET_EVENTS.SPIN_RESULT, result);
  cb?.({ ok: true, result });
}

/** Host removes a participant from future spins on the current spinner slide. */
export async function handleSpinRemove(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<SpinRemoveAck>,
): Promise<void> {
  const parsed = spinRemovePayloadSchema.safeParse(raw);
  const d = data(socket);
  const room = d.pin ? getRoom(d.pin) : undefined;
  if (!parsed.success || !room) {
    cb?.({ ok: false, reason: parsed.success ? "session_not_found" : "invalid" });
    return;
  }
  if (d.role !== "host" || room.hostSocketId !== socket.id) {
    cb?.({ ok: false, reason: "forbidden" });
    return;
  }
  if (!room.participants.has(parsed.data.participantId)) {
    cb?.({ ok: false, reason: "not_found" });
    return;
  }
  room.spinnerExcluded.add(parsed.data.participantId);
  io.to(roomName(room.pin)).emit(SOCKET_EVENTS.STATE_DIFF, {
    spinnerExcludedIds: [...room.spinnerExcluded],
    serverNow: Date.now(),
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
