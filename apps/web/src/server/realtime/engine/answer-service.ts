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
  getReadingSlideDefinition,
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
import { updateSlideProgress } from "./persistence-service";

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
  // write actually executes: a host:lock enqueued in between invalidates
  // the answer instead of racing it. Two answers arriving almost
  // simultaneously also cannot both see "no existing answer" — the loser
  // cleanly gets a "duplicate" ack instead of crashing on the unique
  // (participantId, slideId) constraint without an ack.
  type AnswerResult =
    | {
        status: "ok";
        pending: Promise<boolean>;
        once: boolean;
        liveResults: boolean;
        slideId: string;
        navigationRevision: number;
      }
    | { status: "rejected"; reason: "not_joined" | "locked" | "wrong_slide" | "invalid" | "stale_revision" }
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
    if (!participant.socketIds.has(socket.id)) {
      return { status: "rejected", reason: "not_joined" };
    }
    if (parsed.data.navigationRevision !== room.navigationRevision) {
      return { status: "rejected", reason: "stale_revision" };
    }
    // Enforce the deadline even before a delayed timer callback reaches the queue.
    if (room.phaseEndsAt !== null && Date.now() >= room.phaseEndsAt) {
      return { status: "rejected", reason: "locked" };
    }
    if (!canAcceptAnswer(room, parsed.data.slideId, parsed.data.navigationRevision)) {
      return { status: "rejected", reason: room.phase !== "show" ? "locked" : "wrong_slide" };
    }
    const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
    if (!slide) {
      return { status: "rejected", reason: "wrong_slide" };
    }
    const def = getReadingSlideDefinition(slide.type);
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
    return {
      status: "ok",
      pending,
      once,
      liveResults: def.liveResults,
      slideId,
      navigationRevision: parsed.data.navigationRevision,
    };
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
    room.navigationMode === "live" &&
    room.navigationRevision === write.navigationRevision &&
    room.phase === "show" && room.slideIndex !== null &&
    room.slides[room.slideIndex]?.id === write.slideId;
  // A disconnect does not withdraw a participant. Answers are keyed by participant ID.
  const complete = () => current() && allParticipantsAnswered(
    room.participants.size, room.answers.get(write.slideId)?.size ?? 0,
  );
  if (current()) {
    const answeredCount = room.answers.get(write.slideId)?.size ?? 0;
    room.slideState = { ...room.slideState, answeredCount };
    updateSlideProgress(room, write.slideId, (progress) => ({
      ...progress,
      slideState: { ...room.slideState },
    }));
    io.to(roomName(room.sessionId)).emit(SOCKET_EVENTS.STATE_DIFF, {
      slideState: { ...room.slideState },
      navigationRevision: room.navigationRevision,
      navigationMode: room.navigationMode,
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
  type ReactResult =
    | { status: "ok" }
    | {
        status: "rejected";
        reason: "not_joined" | "session_ended" | "lobby" | "rate_limited" | "persistence_failed";
      };
  let result: ReactResult;
  try {
    result = await enqueue(room, async (): Promise<ReactResult> => {
      const current = data(socket);
      if (
        getRoom(room.sessionId) !== room ||
        current.sessionId !== room.sessionId ||
        current.participantId !== participantId ||
        current.role !== "player"
      ) {
        return { status: "rejected", reason: "not_joined" };
      }
      if (room.status === "ended" || room.phase === "ended") {
        return { status: "rejected", reason: "session_ended" };
      }
      if (room.phase === "lobby") {
        return { status: "rejected", reason: "lobby" };
      }
      const participant = room.participants.get(participantId);
      if (!participant) return { status: "rejected", reason: "not_joined" };
      if (!participant.socketIds.has(socket.id)) {
        return { status: "rejected", reason: "not_joined" };
      }
      if (!canReact(participant.lastReactAt, Date.now(), REACTION_MIN_INTERVAL_MS)) {
        return { status: "rejected", reason: "rate_limited" };
      }
      try {
        await prisma.reaction.create({
          data: { sessionId: room.sessionId, participantId, type: parsed.data.type },
        });
      } catch {
        console.error("Reaction persistence failed");
        return { status: "rejected", reason: "persistence_failed" };
      }
      participant.lastReactAt = Date.now();
      room.reactions = applyReaction(room.reactions, parsed.data.type);
      const payload: ReactionPayload = {
        type: parsed.data.type,
        counts: { ...room.reactions },
      };
      io.to(roomName(room.sessionId)).emit(SOCKET_EVENTS.REACTION, payload);
      return { status: "ok" };
    });
  } catch {
    console.error("Reaction delivery failed");
    cb?.({ ok: false, reason: "persistence_failed" });
    return;
  }
  if (result.status === "rejected") {
    cb?.({ ok: false, reason: result.reason });
    return;
  }
  await prisma.participant
    .updateMany({ where: { id: participantId, sessionId: room.sessionId }, data: { lastSeenAt: new Date() } })
    .catch(() => {});
  cb?.({ ok: true });
}
