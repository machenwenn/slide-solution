import type { Server } from "socket.io";
import {
  applyHostIntent,
  getReadingSlideDefinition,
  type HostIntent,
  type NavigationCommand,
} from "@slide-solution/shared";
import { enqueue, type RoomRuntime } from "../store";
import {
  reloadRoomScores,
  ScoreAttributionError,
  ScoreConflictError,
} from "../slide-handlers/score-attribution";
import { ScoreTimingError } from "../slide-handlers/quiz-scoring";
import { refreshWheelColors } from "./broadcast-service";
import { executeEffect } from "./effect-runner";
import {
  findSessionCommand,
  syncCurrentSlideProgress,
} from "./persistence-service";

const writes = new WeakMap<RoomRuntime, Map<string, Promise<boolean>>>();

export function scheduleAnswerWrite(
  room: RoomRuntime,
  key: string,
  once: boolean,
  persist: () => Promise<void>,
): Promise<boolean> | null {
  const tails = writes.get(room) ?? new Map<string, Promise<boolean>>();
  writes.set(room, tails);
  const previous = tails.get(key);
  if (once && previous) return null;
  const pending = (previous ?? Promise.resolve(true))
    .then(persist)
    .then(() => true, (error: unknown) => {
      console.error("Answer persistence failed", error);
      return false;
    })
    .finally(() => {
      if (tails.get(key) === pending) tails.delete(key);
    });
  tails.set(key, pending);
  return pending;
}

function captureRoom(room: RoomRuntime) {
  return {
    status: room.status,
    phase: room.phase,
    slideIndex: room.slideIndex,
    phaseEndsAt: room.phaseEndsAt,
    serverNow: room.serverNow,
    slideShownAt: room.slideShownAt,
    startedAt: room.startedAt,
    slideState: { ...room.slideState },
    startSlideId: room.startSlideId,
    navigationRevision: room.navigationRevision,
    navigationMode: room.navigationMode,
    slideProgress: room.slideProgress,
  };
}

function restoreRoom(room: RoomRuntime, snapshot: ReturnType<typeof captureRoom>): void {
  room.status = snapshot.status;
  room.phase = snapshot.phase;
  room.slideIndex = snapshot.slideIndex;
  room.phaseEndsAt = snapshot.phaseEndsAt;
  room.serverNow = snapshot.serverNow;
  room.slideShownAt = snapshot.slideShownAt;
  room.startedAt = snapshot.startedAt;
  room.slideState = snapshot.slideState;
  room.startSlideId = snapshot.startSlideId;
  room.navigationRevision = snapshot.navigationRevision;
  room.navigationMode = snapshot.navigationMode;
  room.slideProgress = snapshot.slideProgress;
}

function hasUncertainScoreOrigin(room: RoomRuntime, intent: HostIntent): boolean {
  const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  if (!slide || !slide.timerSeconds || room.slideShownAt !== null) return false;
  const definition = getReadingSlideDefinition(slide.type);
  if (
    intent === "reveal" &&
    (room.phase === "show" || room.phase === "locked")
  ) {
    return definition?.revealsAnswer === true;
  }
  if (
    intent === "next" &&
    (room.phase === "show" || room.phase === "locked")
  ) {
    return definition?.revealOnAdvance === true;
  }
  if ((intent === "previous" || intent === "goto") && room.phase === "locked") {
    return definition?.revealOnAdvance === true;
  }
  return false;
}

export interface IntentCommand extends NavigationCommand {
  navigationRevision: number;
}

export interface IntentResult {
  ok: boolean;
  reason?: string;
  duplicate?: boolean;
}

type IntentGuard = () => boolean | "invalid_transition";

async function runIntent(
  io: Server,
  room: RoomRuntime,
  intent: HostIntent,
  guard?: IntentGuard,
  command?: IntentCommand,
  targetSlideId?: string,
): Promise<IntentResult> {
  const tails = writes.get(room);
  if (tails?.size) await Promise.all(tails.values());
  const guardResult = guard?.();
  if (guardResult === "invalid_transition") return { ok: false, reason: "invalid_transition" };
  if (guardResult === false) return { ok: false, reason: "stale_revision" };
  if (command) {
    const existing = await findSessionCommand(room, command.commandId);
    if (existing) {
      return existing.payloadHash === command.payloadHash
        ? { ok: true, duplicate: true }
        : { ok: false, reason: "invalid" };
    }
    if (room.navigationRevision !== command.navigationRevision) {
      return { ok: false, reason: "stale_revision" };
    }
  }
  if (hasUncertainScoreOrigin(room, intent)) return { ok: false, reason: "invalid_transition" };
  const snapshot = captureRoom(room);
  syncCurrentSlideProgress(room);
  try {
    const applied = await applyIntentNow(io, room, intent, command, targetSlideId);
    return applied ? { ok: true } : { ok: false, reason: "invalid_transition" };
  } catch (error) {
    restoreRoom(room, snapshot);
    if (
      error instanceof ScoreTimingError ||
      error instanceof ScoreConflictError ||
      error instanceof ScoreAttributionError
    ) {
      await reloadRoomScores(room).catch(() => {});
      return { ok: false, reason: "invalid_transition" };
    }
    throw error;
  }
}

export function applyIntent(
  io: Server,
  room: RoomRuntime,
  intent: HostIntent,
  guard?: () => boolean,
): Promise<boolean> {
  return enqueue(room, async () => (await runIntent(io, room, intent, guard)).ok);
}

export function applyCommand(
  io: Server,
  room: RoomRuntime,
  intent: HostIntent,
  command: IntentCommand,
  guard?: IntentGuard,
  targetSlideId?: string,
): Promise<IntentResult> {
  return enqueue(room, () => runIntent(io, room, intent, guard, command, targetSlideId));
}

async function applyIntentNow(
  io: Server,
  room: RoomRuntime,
  intent: HostIntent,
  command?: IntentCommand,
  targetSlideId?: string,
): Promise<boolean> {
  const leavingSlideShownAt = room.slideShownAt;
  const now = Date.now();
  const result = applyHostIntent(room, intent, now, targetSlideId);
  if (!result.ok || result.effects.length === 0) return result.ok;
  room.startSlideId = result.state.startSlideId;
  room.navigationRevision = result.state.navigationRevision;
  room.navigationMode = result.state.navigationMode;
  room.slideProgress = result.state.slideProgress;
  room.phase = result.state.phase;
  room.status = result.state.status;
  room.slideIndex = result.state.slideIndex;
  room.phaseEndsAt = result.state.phaseEndsAt;
  room.serverNow = result.state.serverNow;
  const current = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  const progress = current ? room.slideProgress[current.id] : undefined;
  room.slideState = { ...(progress?.slideState ?? {}) };
  if (result.state.phase === "show") {
    room.slideShownAt = result.state.navigationMode === "review"
      ? progress?.shownAt ?? null
      : now;
  }
  if (intent === "start" && !room.startedAt) room.startedAt = now;
  refreshWheelColors(room, false);
  for (const effect of result.effects) {
    const commanded = command && (effect.type === "persist" || (effect.type === "results" && !effect.readOnly))
      ? { ...effect, command }
      : effect;
    if (
      commanded.type === "results" &&
      commanded.slideIndex !== room.slideIndex &&
      leavingSlideShownAt !== null
    ) {
      await executeEffect(io, room, { ...commanded, shownAt: leavingSlideShownAt });
    } else {
      await executeEffect(io, room, commanded);
    }
  }
  return true;
}
