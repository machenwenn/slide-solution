import type { Server } from "socket.io";
import {
  SOCKET_EVENTS,
  SPINNER_COLORS_KEY,
  assignWheelColors,
  isQuizCategory,
  maskSlideData,
  slideDocumentV1Schema,
  type PlayerSnapshot,
  type PublicSlide,
  type SessionState,
} from "@slide-solution/shared";
import { projectPublicSlide } from "../../../lib/document-v1-adapter";
import { getSlideHandler } from "../slide-handlers";
import { reloadRoomScores } from "../slide-handlers/score-attribution";
import type { ScoreTransition } from "../slide-handlers/types";
import { connectedParticipants, roomName, type CachedAnswer, type RoomRuntime } from "../store";
import {
  currentSlideProgress,
  persistRoomProgress,
  updateSlideProgress,
} from "./persistence-service";

// Everything that turns room state into socket payloads and pushes them out:
// state snapshots (generic + per-player), lobby updates, results,
// leaderboard, and the spinner wheel colors. Pure broadcasting — no game
// rules, no transitions (those live in session-engine.ts).

/**
 * Display roster: only participants currently connected. Disconnected players
 * disappear from the pseudo lists (host, projector) but stay in
 * room.participants / Postgres, so the leaderboard, results and CSV export
 * keep everyone. A rejoin re-adds them here.
 */
function listParticipants(room: RoomRuntime) {
  return connectedParticipants(room)
    .map((p) => ({
      id: p.id,
      displayName: p.displayName,
      kickedAt: p.kickedAt === null ? null : new Date(p.kickedAt).toISOString(),
    }));
}

/**
 * Broadcasts the full current state to the room. Player sockets receive a
 * personalized snapshot (with their own `self`: score, answeredSlideId);
 * host/projector sockets receive the generic state.
 */
export function broadcastState(io: Server, room: RoomRuntime): void {
  const base = buildState(room);
  const playerSocketIds = [...room.participants.values()].flatMap((p) => [...p.socketIds]);
  io.to(roomName(room.sessionId)).except(playerSocketIds).emit(SOCKET_EVENTS.STATE, base);
  for (const p of room.participants.values()) {
    // Every connected window/device of the participant gets its own snapshot.
    for (const sid of p.socketIds) {
      io.to(sid).emit(SOCKET_EVENTS.STATE, buildPlayerSnapshot(room, p.id));
    }
  }
}

/** Membership change: lobby_update + full state so every screen stays live. */
export function broadcastMembership(io: Server, room: RoomRuntime): void {
  io.to(roomName(room.sessionId)).emit(SOCKET_EVENTS.LOBBY_UPDATE, {
    participants: listParticipants(room),
  });
  broadcastState(io, room);
}

function publicSlide(room: RoomRuntime, index: number): PublicSlide | null {
  const s = room.slides[index];
  if (!s) return null;
  // Every broadcast traverses the V1 contract's explicit role/phase filter:
  // the runtime slide is validated as a slide document, then projected for
  // the public role — private notes and media references never leave the
  // projection, and solutions stay masked until the reveal phases. A room
  // slide that fails validation (legacy data) keeps the previous direct
  // masking path rather than breaking a live session.
  const docSlide = slideDocumentV1Schema.safeParse({
    id: s.id,
    data: s.data,
    timerSeconds: s.timerSeconds,
    speakerNotes: null,
    imageId: s.imageId ?? null,
  });
  if (docSlide.success) {
    return projectPublicSlide(docSlide.data, s.position, room.phase, s.imageUrl, "public");
  }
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
  const current = room.slideIndex === null ? undefined : room.slides[room.slideIndex];
  const progress = currentSlideProgress(room);
  return {
    pin: room.pin,
    status: room.status,
    phase: room.phase,
    serverNow: Date.now(),
    phaseEndsAt: room.phaseEndsAt,
    slideIndex: room.slideIndex,
    slidesCount: room.slides.length,
    slide: room.slideIndex === null ? null : publicSlide(room, room.slideIndex),
    navigationRevision: room.navigationRevision,
    navigationMode: room.navigationMode,
    results: progress?.results ?? null,
    slideEvent: progress?.slideEvent ?? null,
    participants: listParticipants(room),
    slideState: {
      ...room.slideState,
      ...(current && isQuizCategory(current.type)
        ? { answeredCount: room.answers.get(current.id)?.size ?? 0 }
        : {}),
    },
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

/**
 * Builds the RESULTS payload via the current slide type's handler and
 * broadcasts it. All type-specific logic (scoring, walls, aggregates) lives
 * in server/realtime/slide-handlers/<type>.ts.
 */
export async function emitResults(
  io: Server,
  room: RoomRuntime,
  slideIndex: number,
  shownAt?: number,
  transition?: Pick<ScoreTransition, "fromPhase" | "fromSlideId" | "fromNavigationRevision" | "command">,
  readOnly = false,
): Promise<void> {
  const navigationRevision = room.navigationRevision;
  const slide = room.slides[slideIndex];
  if (!slide) return;
  const handler = getSlideHandler(slide.type);
  if (!handler) return;
  const answerMap: Map<string, CachedAnswer> = room.answers.get(slide.id) ?? new Map<string, CachedAnswer>();
  const answers = [...answerMap.entries()].map(([participantId, a]) => ({
    participantId,
    payload: a.payload,
    receivedAt: a.receivedAt,
  }));
  const payload = await handler.buildResults({
    room,
    slide,
    slideIndex,
    answers,
    shownAt,
    scoreTransition: transition && !readOnly ? {
      ...transition,
      status: room.status,
      phase: room.phase,
      slideIndex: room.slideIndex,
      phaseEndsAt: room.phaseEndsAt,
      slideShownAt: room.slideShownAt,
      startedAt: room.startedAt,
    } : undefined,
  });
  if (room.navigationRevision !== navigationRevision) return;
  const published = { ...payload, navigationRevision };
  updateSlideProgress(room, slide.id, (progress) => ({
    ...progress,
    results: published,
    resultsVisible: true,
  }));
  try {
    await persistRoomProgress(room);
    io.to(roomName(room.sessionId)).emit(SOCKET_EVENTS.RESULTS, published);
  } catch (error) {
    await reloadRoomScores(room).catch(() => {});
    console.error("Results publication failed; scores reloaded from Postgres", error);
  }
}

export function emitLeaderboard(io: Server, room: RoomRuntime): void {
  const entries = [...room.participants.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map((p, i) => ({
      rank: i + 1,
      participantId: p.id,
      displayName: p.displayName,
      score: p.score,
    }));
  io.to(roomName(room.sessionId)).emit(SOCKET_EVENTS.LEADERBOARD, {
    entries,
    navigationRevision: room.navigationRevision,
  });
}

/**
 * Wheel colors are server-authoritative: stored per slide in slideState and
 * broadcast with the state, so every screen renders the identical wheel.
 * Entering a spinner slide assigns them; every join/rejoin/disconnect while the
 * spinner slide is current reshuffles ALL colors (adjacency-safe, see wheel.ts).
 * Disconnected participants are excluded from the wheel (they stay in the
 * persisted roster, just not on screen).
 */
export function refreshWheelColors(room: RoomRuntime, reshuffle: boolean): void {
  const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  if (room.navigationMode !== "live" || !slide || slide.type !== "spinner") return;
  if (!reshuffle && SPINNER_COLORS_KEY in room.slideState) return;
  room.slideState[SPINNER_COLORS_KEY] = assignWheelColors(
    connectedParticipants(room).map((p) => p.id),
  );
}
