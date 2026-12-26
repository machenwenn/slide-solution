import type { Server, Socket } from "socket.io";
import { type Prisma } from "@prisma/client";
import {
  SOCKET_EVENTS,
  REACTION_MIN_INTERVAL_MS,
  allParticipantsAnswered,
  answerPayloadSchema,
  applyReaction,
  canAcceptAnswer,
  canReact,
  getSlideDefinition,
  reactPayloadSchema,
  type AnswerAck,
  type ReactAck,
  type ReactionPayload,
} from "@slide-solution/shared";
import { prisma } from "../../db";
import { enqueue, getRoom, roomName } from "../store";
import { allow, data, type Ack } from "./context";
import { emitResults } from "./broadcast-service";
import { applyIntent, scheduleAnswerWrite } from "./session-engine";

// Player input: answers (with the per-session serialized check-then-write and
// the quiz auto-lock) and live reactions.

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
  const room = d.sessionId ? getRoom(d.sessionId) : undefined;
  if (!room || d.role !== "player" || !d.participantId) {
    cb?.({ ok: false, reason: "not_joined" });
    return;
  }
  const participantId = d.participantId;
  if (!(await allow("answer", `${room.sessionId}:${participantId}`))) {
    cb?.({ ok: false, reason: "rate_limited" });
    return;
  }
  // Check-then-write on the answer, serialized per session. ALL room-state-
  // dependent authorization checks run INSIDE the queue, at the moment the
  // write actually executes: a host:lock or host:kick enqueued in between
  // invalidates the answer instead of racing it. Two answers arriving almost
  // simultaneously also cannot both see "no existing answer" — the loser
  // cleanly gets a "duplicate" ack instead of crashing on the unique
  // (participantId, slideId) constraint without an ack.
  type AnswerResult =
    | { status: "ok"; pending: Promise<boolean>; once: boolean; liveResults: boolean; slideId: string }
    | { status: "rejected"; reason: "not_joined" | "kicked" | "locked" | "wrong_slide" | "invalid" }
    | { status: "duplicate" };
  // Reserve the write synchronously. Only published answers are visible to scoring.
  const decide = (): AnswerResult => {
    if (getRoom(room.sessionId) !== room || data(socket).sessionId !== room.sessionId) {
      return { status: "rejected", reason: "not_joined" };
    }
    const participant = room.participants.get(participantId);
    if (!participant) {
      return { status: "rejected", reason: "not_joined" };
    }
    // A kicked participant cannot answer until they rejoin (rejoin clears the mark).
    if (participant.kickedAt !== null) {
      return { status: "rejected", reason: "kicked" };
    }
    // The socket must still be attached to the participant: a kick detaches the
    // old sockets (socketIds cleared) without disconnecting them, so after a
    // rejoin from another window a stale socket could otherwise answer again.
    if (!participant.socketIds.has(socket.id)) {
      return { status: "rejected", reason: "kicked" };
    }
    // Enforce the deadline even before a delayed timer callback reaches the queue.
    if (room.phaseEndsAt !== null && Date.now() >= room.phaseEndsAt) {
      return { status: "rejected", reason: "locked" };
    }
    if (!canAcceptAnswer(room, parsed.data.slideId)) {
      return { status: "rejected", reason: room.phase !== "show" ? "locked" : "wrong_slide" };
    }
    const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
    if (!slide) {
      return { status: "rejected", reason: "wrong_slide" };
    }
    const def = getSlideDefinition(slide.type);
    if (!def || def.answerPolicy === "none" || !def.playerPayloadSchema) {
      return { status: "rejected", reason: "invalid" };
    }
    const payloadParsed = def.playerPayloadSchema.safeParse(parsed.data.payload);
    if (!payloadParsed.success) {
      return { status: "rejected", reason: "invalid" };
    }
    const existing = room.answers.get(slide.id)?.get(participantId);
    // Answer policy comes from the slide type definition: "once" (e.g. quiz)
    // rejects duplicates; "replace" (poll / wordcloud / opentext) allows
    // changing the answer while the slide is in "show".
    if (existing && def.answerPolicy === "once") {
      return { status: "duplicate" };
    }
    const receivedAt = Date.now();
    const slideId = slide.id;
    const once = def.answerPolicy === "once";
    const pending = scheduleAnswerWrite(room, JSON.stringify([slideId, participantId]), once, async () => {
      const data = { payload: payloadParsed.data as Prisma.InputJsonValue, receivedAt: new Date(receivedAt) };
      // A previous replacement may have succeeded or failed since admission.
      if (room.answers.get(slideId)?.has(participantId)) {
        await prisma.answer.update({ where: { participantId_slideId: { participantId, slideId } }, data });
      } else {
        await prisma.answer.create({ data: { participantId, slideId, ...data } });
      }
      let answers = room.answers.get(slideId);
      if (!answers) {
        answers = new Map();
        room.answers.set(slideId, answers);
      }
      answers.set(participantId, { payload: payloadParsed.data, receivedAt });
    });
    if (!pending) return { status: "duplicate" };
    return { status: "ok", pending, once, liveResults: def.liveResults, slideId };
  };
  const write = await enqueue(room, () => Promise.resolve(decide()));
  if (write.status !== "ok") {
    cb?.({ ok: false, reason: write.status === "duplicate" ? "duplicate" : write.reason });
    return;
  }
  if (!(await write.pending)) {
    // Use the existing negative acknowledgement so the player can retry.
    cb?.({ ok: false, reason: "invalid" });
    return;
  }
  await prisma.participant.update({
    where: { id: participantId },
    data: { lastSeenAt: new Date() },
  }).catch((error: unknown) => console.error("Participant heartbeat failed", error));

  const current = () => getRoom(room.sessionId) === room && data(socket).sessionId === room.sessionId &&
    room.phase === "show" && room.slideIndex !== null &&
    room.slides[room.slideIndex]?.id === write.slideId;
  // A disconnect does not withdraw a participant. Answers are keyed by participant ID.
  const complete = () => current() && allParticipantsAnswered(
    room.participants.size, room.answers.get(write.slideId)?.size ?? 0,
  );
  if (current()) {
    const answeredCount = room.answers.get(write.slideId)?.size ?? 0;
    room.slideState = { ...room.slideState, answeredCount };
    io.to(roomName(room.sessionId)).emit(SOCKET_EVENTS.STATE_DIFF, {
      slideState: { ...room.slideState },
      serverNow: Date.now(),
    });
    // Check again inside the queue in case the host advanced in the meantime.
    if (write.once && complete()) await applyIntent(io, room, "lock", complete);
    if (write.liveResults && room.slideIndex !== null) {
      await emitResults(io, room, room.slideIndex);
    }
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
  const room = d.sessionId ? getRoom(d.sessionId) : undefined;
  if (!room || d.role !== "player" || !d.participantId) {
    cb?.({ ok: false, reason: "not_joined" });
    return;
  }
  const participantId = d.participantId;
  if (!(await allow("react", `${room.sessionId}:${participantId}`))) {
    cb?.({ ok: false, reason: "rate_limited" });
    return;
  }
  // As in handleAnswer, every room-state-dependent check runs INSIDE the
  // session queue, at execution time (a kick/lock enqueued in between wins).
  type ReactResult =
    | { status: "ok" }
    | { status: "rejected"; reason: "not_joined" | "session_ended" | "lobby" | "kicked" | "rate_limited" };
  const check = (): ReactResult => {
    if (getRoom(room.sessionId) !== room || data(socket).sessionId !== room.sessionId) {
      return { status: "rejected", reason: "not_joined" };
    }
    if (room.status === "ended") {
      return { status: "rejected", reason: "session_ended" };
    }
    // No reactions during the lobby: the UI hides them there, the server
    // refuses them so tallies cannot accumulate invisibly.
    if (room.phase === "lobby") {
      return { status: "rejected", reason: "lobby" };
    }
    const participant = room.participants.get(participantId);
    if (!participant) {
      return { status: "rejected", reason: "not_joined" };
    }
    // A kicked participant cannot react until they rejoin (rejoin clears the mark).
    if (participant.kickedAt !== null) {
      return { status: "rejected", reason: "kicked" };
    }
    // Same stale-socket guard as handleAnswer: the socket must still be
    // attached to the participant (a kick detaches old sockets, a rejoin from
    // another window must not re-authorize them).
    if (!participant.socketIds.has(socket.id)) {
      return { status: "rejected", reason: "kicked" };
    }
    // Anti-flood: at most one reaction per 0.5s per participant.
    const now = Date.now();
    if (!canReact(participant.lastReactAt, now, REACTION_MIN_INTERVAL_MS)) {
      return { status: "rejected", reason: "rate_limited" };
    }
    participant.lastReactAt = now;
    room.reactions = applyReaction(room.reactions, parsed.data.type);
    return { status: "ok" };
  };
  const result = await enqueue(room, () => Promise.resolve(check()));
  if (result.status === "rejected") {
    cb?.({ ok: false, reason: result.reason });
    return;
  }
  await prisma.participant
    .update({ where: { id: participantId }, data: { lastSeenAt: new Date() } })
    .catch(() => {});
  // Persist the accepted reaction so past sessions can show per-emoji totals
  // (see /profile). Best-effort: a failed write must not break the live tally.
  await prisma.reaction
    .create({
      data: { sessionId: room.sessionId, participantId, type: parsed.data.type },
    })
    .catch(() => {});
  const payload: ReactionPayload = {
    type: parsed.data.type,
    counts: { ...room.reactions },
  };
  io.to(roomName(room.sessionId)).emit(SOCKET_EVENTS.REACTION, payload);
  cb?.({ ok: true });
}
