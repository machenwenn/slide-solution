import { randomUUID } from "node:crypto";
import type { Server, Socket } from "socket.io";
import { Prisma } from "@prisma/client";
import {
  SOCKET_EVENTS,
  SPINNER_COLORS_KEY,
  answerPayloadSchema,
  assignWheelColors,
  applyHostIntent,
  applyReaction,
  canReact,
  REACTION_MIN_INTERVAL_MS,
  reactPayloadSchema,
  allParticipantsAnswered,
  canAcceptAnswer,
  canJoinSession,
  isEndedSessionViewable,
  getSlideDefinition,
  hostActionPayloadSchema,
  hostKickPayloadSchema,
  joinPayloadSchema,
  maskSlideData,
  pinPayloadSchema,
  reconnectPayloadSchema,
  type Effect,
  type HostIntent,
  type HostActionAck,
  type HostKickAck,
  type JoinAck,
  type AnswerAck,
  type HostHelloAck,
  type ViewerHelloAck,
  type PlayerSnapshot,
  type PublicSlide,
  type ReactAck,
  type ReactionPayload,
  type SessionState,
  type SlideEventPayload,
} from "@slide-solution/shared";
import { prisma } from "../db";
import { endedSessionGraceMs } from "../ended-grace";
import { getRateLimiter, MAX_PARTICIPANTS_PER_SESSION, RATE_LIMITS } from "../rate-limit";
import { getSessionSecret } from "../session";
import { SESSION_COOKIE, verifySessionToken } from "../session-token";
import { getSlideHandler } from "./slide-handlers";
import { enqueue, getOrLoadRoom, getRoom, listRooms, removeRoom, roomName, type RoomParticipant, type RoomRuntime } from "./store";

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
  // deploy/nginx overwrites X-Forwarded-For with $remote_addr, so the header
  // holds exactly the address our proxy saw. Still, take the LAST entry: in
  // a proxy chain the rightmost value is the one added by the proxy closest
  // to us, while client-supplied leading entries are spoofable.
  const xff = socket.handshake.headers["x-forwarded-for"];
  const raw = Array.isArray(xff) ? xff[0] : xff;
  const parts = raw?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  if (parts.length > 0) return parts[parts.length - 1] ?? "unknown";
  return socket.handshake.address ?? "unknown";
}

/** Fixed-window rate limit; returns true when the hit is allowed. */
async function allow(scope: keyof typeof RATE_LIMITS, key: string): Promise<boolean> {
  const limiter = await getRateLimiter();
  const budget = RATE_LIMITS[scope];
  const rl = await limiter.check(scope, key, budget.limit, budget.windowMs);
  return rl.allowed;
}

/**
 * Display roster: only participants currently connected and not kicked.
 * Disconnected or kicked players disappear from the pseudo lists (host,
 * projector) but stay in room.participants / Postgres, so the leaderboard,
 * results and the CSV export keep everyone. A rejoin re-adds them here.
 */
function listParticipants(room: RoomRuntime) {
  return [...room.participants.values()]
    .filter((p) => p.socketIds.size > 0 && p.kickedAt === null)
    .map((p) => ({
      id: p.id,
      displayName: p.displayName,
      kickedAt: p.kickedAt === null ? null : new Date(p.kickedAt).toISOString(),
    }));
}

/**
 * Participants that must answer before a "once" slide auto-locks: currently
 * connected and not kicked. Disconnected or kicked players stay in
 * room.participants (persisted roster, leaderboard, CSV) but must not block
 * the auto-lock — otherwise one player closing their phone would stall the
 * quiz until the timer runs out.
 */
function activeParticipantCount(room: RoomRuntime): number {
  let n = 0;
  for (const p of room.participants.values()) {
    if (p.socketIds.size > 0 && p.kickedAt === null) n++;
  }
  return n;
}

/**
 * Broadcasts the full current state to the room. Player sockets receive a
 * personalized snapshot (with their own `self`: score, answeredSlideId);
 * host/projector sockets receive the generic state.
 */
function broadcastState(io: Server, room: RoomRuntime): void {
  const base = buildState(room);
  const playerSocketIds = [...room.participants.values()].flatMap((p) => [...p.socketIds]);
  io.to(roomName(room.pin)).except(playerSocketIds).emit(SOCKET_EVENTS.STATE, base);
  for (const p of room.participants.values()) {
    // Every connected window/device of the participant gets its own snapshot.
    for (const sid of p.socketIds) {
      io.to(sid).emit(SOCKET_EVENTS.STATE, buildPlayerSnapshot(room, p.id));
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
    slideState: { ...room.slideState },
    reactions: { ...room.reactions },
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
      displayName: p?.displayName ?? "",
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
          phaseEndsAt: room.phaseEndsAt ? new Date(room.phaseEndsAt) : null,
          ...(room.startedAt ? { startedAt: new Date(room.startedAt) } : {}),
          ...(room.status === "ended" ? { endedAt: new Date() } : {}),
        },
      });
      break;
    case "state":
      broadcastState(io, room);
      break;
    case "results":
      await emitResults(io, room, effect.slideIndex, effect.shownAt);
      break;
    case "leaderboard":
      await emitLeaderboard(io, room);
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

/**
 * Builds the RESULTS payload via the current slide type's handler and
 * broadcasts it. All type-specific logic (scoring, walls, aggregates) lives
 * in server/realtime/slide-handlers/<type>.ts.
 */
async function emitResults(
  io: Server,
  room: RoomRuntime,
  slideIndex: number,
  shownAt?: number,
): Promise<void> {
  const slide = room.slides[slideIndex];
  if (!slide) return;
  const handler = getSlideHandler(slide.type);
  if (!handler) return;
  const answerMap = room.answers.get(slide.id) ?? new Map();
  const answers = [...answerMap.entries()].map(([participantId, a]) => ({
    participantId,
    payload: a.payload,
    receivedAt: a.receivedAt,
  }));
  const payload = await handler.buildResults({ room, slide, slideIndex, answers, shownAt });
  io.to(roomName(room.pin)).emit(SOCKET_EVENTS.RESULTS, payload);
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

/**
 * Wheel colors are server-authoritative: stored per slide in slideState and
 * broadcast with the state, so every screen renders the identical wheel.
 * Entering a spinner slide assigns them; every join/kick/disconnect while the
 * spinner slide is current reshuffles ALL colors (adjacency-safe, see wheel.ts).
 * Kicked or disconnected participants are excluded from the wheel (they stay
 * in the persisted roster, just not on screen).
 */
function refreshWheelColors(room: RoomRuntime, reshuffle: boolean): void {
  const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  if (!slide || slide.type !== "spinner") return;
  if (!reshuffle && SPINNER_COLORS_KEY in room.slideState) return;
  room.slideState[SPINNER_COLORS_KEY] = assignWheelColors(
    [...room.participants.values()]
      .filter((p) => p.socketIds.size > 0 && p.kickedAt === null)
      .map((p) => p.id),
  );
}

/**
 * Applies a host intent to a room and executes the resulting effects.
 * Serialized per session: host intents, timer ticks and the quiz auto-lock
 * can fire concurrently — the queue keeps their check-then-write sections
 * from interleaving (e.g. two transitions racing on the same phase).
 */
export function applyIntent(
  io: Server,
  room: RoomRuntime,
  intent: HostIntent,
): Promise<boolean> {
  return enqueue(room, () => applyIntentNow(io, room, intent));
}

async function applyIntentNow(
  io: Server,
  room: RoomRuntime,
  intent: HostIntent,
): Promise<boolean> {
  // Captured before the state update: a results effect for the LEAVING slide
  // (reveal on advance, e.g. into a leaderboard slide) must use the leaving slide's
  // shownAt for the speed bonus, not the new slide's.
  const leavingSlideShownAt = room.slideShownAt;
  const result = applyHostIntent(room, intent, Date.now());
  if (!result.ok) return false;
  if (result.state.slideIndex !== room.slideIndex) {
    // Per-slide transient state (owned by the slide type's handler) resets
    // when the slide changes.
    room.slideState = {};
  }
  room.phase = result.state.phase;
  room.status = result.state.status;
  room.slideIndex = result.state.slideIndex;
  room.phaseEndsAt = result.state.phaseEndsAt;
  room.serverNow = result.state.serverNow;
  if (result.state.phase === "show") room.slideShownAt = Date.now();
  if (intent === "start" && !room.startedAt) room.startedAt = Date.now();
  refreshWheelColors(room, false);
  for (const effect of result.effects) {
    if (
      effect.type === "results" &&
      effect.slideIndex !== room.slideIndex &&
      leavingSlideShownAt !== null
    ) {
      await executeEffect(io, room, { ...effect, shownAt: leavingSlideShownAt });
    } else {
      await executeEffect(io, room, effect);
    }
  }
  return true;
}

/**
 * Re-arms slide timers after a process restart: recoverRooms() rebuilds rooms
 * from Postgres with the persisted phaseEndsAt; a "show" phase whose timer is
 * still in the future gets its setTimeout re-armed, one already past fires
 * "tick" immediately so the slide locks instead of staying answerable forever.
 */
export function resumeRoomTimers(io: Server): void {
  for (const room of listRooms()) {
    if (room.phase !== "show" || room.phaseEndsAt === null) continue;
    if (room.timerHandle) clearTimeout(room.timerHandle);
    const delay = Math.max(0, room.phaseEndsAt - Date.now());
    room.timerHandle = setTimeout(() => {
      void applyIntent(io, room, "tick");
    }, delay);
  }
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
  room.hostSocketIds.add(socket.id);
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
  // Rate limited per IP, and a rate-limited attempt gets the SAME
  // "session_not_found" ack as an unknown PIN: the endpoint must not become
  // a PIN-enumeration oracle (player:join is limited per PIN + globally).
  if (!(await allow("viewerHello", socketIp(socket)))) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  const room = parsed.success ? await getOrLoadRoom(parsed.data.pin) : undefined;
  if (!parsed.success || !room) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  // An ended session stays viewable (thank-you screen) only within the grace
  // window; afterwards the page itself 404s, so reject here too.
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
  room.participants.set(participant.id, rp);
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
  const existing = room.participants.get(participant.id);
  if (existing) {
    // Multi-window/multi-device: the same session ID may be online from
    // several sockets at once — add this socket, keep the others.
    existing.socketIds.add(socket.id);
    // Rejoining clears a previous kick: same participant, score preserved.
    existing.kickedAt = null;
  } else {
    room.participants.set(participant.id, {
      id: participant.id,
      displayName: participant.displayName,
      score: participant.score,
      reconnectToken: participant.reconnectToken,
      socketIds: new Set([socket.id]),
      lastReactAt: 0,
      kickedAt: null,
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
    data: { lastSeenAt: new Date(), kickedAt: null },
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
  const participantId = d.participantId;
  const participant = room.participants.get(participantId);
  if (!participant) {
    cb?.({ ok: false, reason: "not_joined" });
    return;
  }
  // A kicked participant cannot answer until they rejoin (rejoin clears the mark).
  if (participant.kickedAt !== null) {
    cb?.({ ok: false, reason: "kicked" });
    return;
  }
  // The socket must still be attached to the participant: a kick detaches the
  // old sockets (socketIds cleared) without disconnecting them, so after a
  // rejoin from another window a stale socket could otherwise answer again.
  if (!participant.socketIds.has(socket.id)) {
    cb?.({ ok: false, reason: "kicked" });
    return;
  }
  if (!(await allow("answer", `${d.pin}:${participantId}`))) {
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
  const def = getSlideDefinition(slide.type);
  if (!def || def.answerPolicy === "none" || !def.playerPayloadSchema) {
    cb?.({ ok: false, reason: "invalid" });
    return;
  }
  const payloadParsed = def.playerPayloadSchema.safeParse(parsed.data.payload);
  if (!payloadParsed.success) {
    cb?.({ ok: false, reason: "invalid" });
    return;
  }
  // Check-then-write on the answer, serialized per session: two answers
  // arriving almost simultaneously would both see "no existing answer" and
  // race on the unique (participantId, slideId) constraint — the loser used
  // to crash without ever acking. In the queue the second one cleanly sees
  // the first and gets a "duplicate" ack.
  const write = await enqueue(room, async (): Promise<{ status: "ok"; answeredCount: number } | { status: "duplicate" }> => {
    const existing = room.answers.get(slide.id)?.get(participantId);
    // Answer policy comes from the slide type definition: "once" (e.g. quiz)
    // rejects duplicates; "replace" (poll / wordcloud / opentext) allows
    // changing the answer while the slide is in "show".
    if (existing && def.answerPolicy === "once") {
      return { status: "duplicate" };
    }
    const receivedAt = Date.now();
    if (existing) {
      await prisma.answer.update({
        where: { participantId_slideId: { participantId, slideId: slide.id } },
        data: {
          payload: payloadParsed.data as Prisma.InputJsonValue,
          receivedAt: new Date(receivedAt),
        },
      });
    } else {
      await prisma.answer.create({
        data: {
          participantId,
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
    m.set(participantId, { payload: payloadParsed.data, receivedAt });
    return { status: "ok", answeredCount: m.size };
  });
  if (write.status === "duplicate") {
    cb?.({ ok: false, reason: "duplicate" });
    return;
  }
  await prisma.participant.update({
    where: { id: participantId },
    data: { lastSeenAt: new Date() },
  });
  // Live answered count for the current slide (projector badge "x/y answered"):
  // kept in slideState so it resets automatically when the slide changes.
  const answeredCount = write.answeredCount;
  room.slideState = { ...room.slideState, answeredCount };
  io.to(roomName(room.pin)).emit(SOCKET_EVENTS.STATE_DIFF, {
    slideState: { ...room.slideState },
    serverNow: Date.now(),
  });
  // Auto-lock a "once" slide (quiz) as soon as every CONNECTED, non-kicked
  // participant has answered: no need to wait for the slide timer to run out.
  // Disconnected/kicked players stay in the persisted roster but don't count.
  if (
    def.answerPolicy === "once" &&
    room.phase === "show" &&
    allParticipantsAnswered(activeParticipantCount(room), answeredCount)
  ) {
    await applyIntent(io, room, "lock");
  }
  // Slide types with liveResults (poll / wordcloud / opentext) re-broadcast
  // the aggregate on each answer while the slide is shown.
  if (def.liveResults && room.slideIndex !== null) {
    await emitResults(io, room, room.slideIndex);
  }
  cb?.({ ok: true });
}

/**
 * Live emoji reaction from a joined player. The server is the only counter
 * (ADR 0004): it increments the tally and broadcasts the full counts to the
 * room, so the projector can animate + display totals. Reactions are session-
 * wide (not per slide) and accepted once the session has left the lobby,
 * until the session ends.
 */
export async function handleReact(
  io: Server,
  socket: Socket,
  raw: unknown,
  cb?: Ack<ReactAck>,
): Promise<void> {
  const parsed = reactPayloadSchema.safeParse(raw);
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
  if (room.status === "ended") {
    cb?.({ ok: false, reason: "session_ended" });
    return;
  }
  // No reactions during the lobby: the UI hides them there, the server
  // refuses them so tallies cannot accumulate invisibly.
  if (room.phase === "lobby") {
    cb?.({ ok: false, reason: "lobby" });
    return;
  }
  const participant = room.participants.get(d.participantId);
  if (!participant) {
    cb?.({ ok: false, reason: "not_joined" });
    return;
  }
  // A kicked participant cannot react until they rejoin (rejoin clears the mark).
  if (participant.kickedAt !== null) {
    cb?.({ ok: false, reason: "kicked" });
    return;
  }
  // Same stale-socket guard as handleAnswer: the socket must still be
  // attached to the participant (a kick detaches old sockets, a rejoin from
  // another window must not re-authorize them).
  if (!participant.socketIds.has(socket.id)) {
    cb?.({ ok: false, reason: "kicked" });
    return;
  }
  if (!(await allow("react", `${d.pin}:${d.participantId}`))) {
    cb?.({ ok: false, reason: "rate_limited" });
    return;
  }
  // Anti-flood: at most one reaction per 0.1s per participant.
  const now = Date.now();
  if (participant && !canReact(participant.lastReactAt, now, REACTION_MIN_INTERVAL_MS)) {
    cb?.({ ok: false, reason: "rate_limited" });
    return;
  }
  if (participant) participant.lastReactAt = now;
  room.reactions = applyReaction(room.reactions, parsed.data.type);
  await prisma.participant
    .update({ where: { id: d.participantId }, data: { lastSeenAt: new Date() } })
    .catch(() => {});
  const payload: ReactionPayload = {
    type: parsed.data.type,
    counts: { ...room.reactions },
  };
  io.to(roomName(room.pin)).emit(SOCKET_EVENTS.REACTION, payload);
  cb?.({ ok: true });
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
  const room = d.pin ? getRoom(d.pin) : undefined;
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
    io.to(roomName(room.pin)).emit(SOCKET_EVENTS.STATE_DIFF, {
      slideState: { ...room.slideState },
      serverNow: Date.now(),
    });
  }
  const event: SlideEventPayload | undefined = outcome.event
    ? { slideId: slide.id, name: outcome.event.name, data: outcome.event.data }
    : undefined;
  if (event) {
    io.to(roomName(room.pin)).emit(SOCKET_EVENTS.SLIDE_EVENT, event);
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
  const room = d.pin ? getRoom(d.pin) : undefined;
  if (!room) {
    cb?.({ ok: false, reason: "session_not_found" });
    return;
  }
  if (d.role !== "host" || !room.hostSocketIds.has(socket.id)) {
    cb?.({ ok: false, reason: "forbidden" });
    return;
  }
  const ok = await applyIntent(io, room, intent);
  cb?.(ok ? { ok: true } : { ok: false, reason: "invalid_transition" });
}

/**
 * Host kick: marks the participant as kicked (`kickedAt` = latest kick time,
 * a re-kick overwrites it) and detaches their socket (`kicked` event + leave
 * room), but the participant STAYS in the room and in Postgres — score and
 * answers are preserved, so the roster never shrinks and the CSV export
 * keeps every player. A kicked player may rejoin (rejoin clears `kickedAt`).
 * Returns the kicked participant (undefined when the id is unknown).
 */
async function kickParticipant(
  io: Server,
  room: RoomRuntime,
  participantId: string,
): Promise<RoomParticipant | undefined> {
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
}

/** Shared guard for host moderation events: only the room's host socket may act. */
function hostModerationGuard(
  socket: Socket,
  raw: unknown,
  schema: typeof hostKickPayloadSchema,
): { room?: RoomRuntime; participantId?: string; error?: "invalid" | "session_not_found" | "forbidden" } {
  const parsed = schema.safeParse(raw);
  const d = data(socket);
  const room = d.pin ? getRoom(d.pin) : undefined;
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

export function handleDisconnect(io: Server, socket: Socket): void {
  const d = data(socket);
  if (!d.pin) return;
  const room = getRoom(d.pin);
  if (!room) return;
  if (d.role === "player" && d.participantId) {
    const p = room.participants.get(d.participantId);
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
    void prisma.participant
      .update({ where: { id: d.participantId }, data: { lastSeenAt: new Date() } })
      .catch(() => {});
  }
  if (d.role === "host") {
    room.hostSocketIds.delete(socket.id);
  }
}
