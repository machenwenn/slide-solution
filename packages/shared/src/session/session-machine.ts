import type { SessionPhase, SessionStatus } from "./session";
import { getReadingSlideDefinition } from "../slides";
import { hasSlideTimer } from "./timer";

// Pure session state machine. The server is the only writer (ADR 0004);
// this reducer is pure and unit-tested here, the server executes the
// returned effects (broadcasts, persistence, timers).
// Phases: lobby -> show -> locked -> reveal -> (next show | leaderboard) -> ended.
// "reveal" is available on slide types whose definition sets revealsAnswer
// (currently quiz); the leaderboard is NOT shown after every slide anymore:
// entering a "leaderboard" slide emits the leaderboard event.

export interface RoomSlideMeta {
  id: string;
  position: number;
  type: string;
  timerSeconds: number | null;
}

export interface RoomState {
  pin: string;
  sessionId: string;
  // The source deck may be deleted while this snapshot is live.
  deckId: string | null;
  status: SessionStatus;
  phase: SessionPhase;
  slideIndex: number | null;
  slides: RoomSlideMeta[];
  serverNow: number;
  phaseEndsAt: number | null;
}

export type HostIntent = "start" | "next" | "lock" | "reveal" | "end" | "tick";

export type Effect =
  | { type: "state" }
  | {
      type: "results";
      slideIndex: number;
      fromPhase: SessionPhase;
      fromSlideId: string;
      shownAt?: number;
    }
  | { type: "leaderboard" }
  | { type: "persist" }
  | { type: "timer"; endsAt: number }
  | { type: "timer_clear" }
  | { type: "session_ended" };

export type MachineResult =
  | { ok: true; state: RoomState; effects: Effect[] }
  | { ok: false; reason: "invalid_transition" };

export function currentSlide(state: RoomState): RoomSlideMeta | null {
  if (state.slideIndex === null) return null;
  return state.slides[state.slideIndex] ?? null;
}

function timerFor(
  slide: RoomSlideMeta | null,
  now: number,
): { phaseEndsAt: number | null; effect: Effect } {
  const duration = slide && hasSlideTimer(slide.type) ? slide.timerSeconds : null;
  const endsAt = duration ? now + duration * 1000 : null;
  return {
    phaseEndsAt: endsAt,
    effect: endsAt === null ? { type: "timer_clear" } : { type: "timer", endsAt },
  };
}

function advance(
  base: RoomState,
  now: number,
  emitResults: boolean,
): MachineResult {
  const nextIndex = (base.slideIndex ?? -1) + 1;
  const effects: Effect[] = [];
  const leavingSlide = base.slideIndex === null ? null : base.slides[base.slideIndex] ?? null;
  if (emitResults && base.slideIndex !== null && leavingSlide) {
    effects.push({
      type: "results",
      slideIndex: base.slideIndex,
      fromPhase: base.phase,
      fromSlideId: leavingSlide.id,
    });
  }
  if (effects.length === 0) effects.push({ type: "persist" });
  effects.push({ type: "state" });
  const nextSlide = nextIndex < base.slides.length ? (base.slides[nextIndex] ?? null) : null;
  // Entering a leaderboard slide emits the current ranking.
  if (nextSlide?.type === "leaderboard") {
    effects.push({ type: "leaderboard" });
  }
  if (nextIndex >= base.slides.length) {
    return {
      ok: true,
      state: { ...base, serverNow: now, phase: "leaderboard", phaseEndsAt: null },
      effects: [...effects, { type: "leaderboard" }, { type: "timer_clear" }],
    };
  }
  const target = base.slides[nextIndex] ?? null;
  const { phaseEndsAt, effect } = timerFor(target, now);
  return {
    ok: true,
    state: {
      ...base,
      serverNow: now,
      status: "running",
      phase: "show",
      slideIndex: nextIndex,
      phaseEndsAt,
    },
    effects: [...effects, effect],
  };
}

export function applyHostIntent(
  state: RoomState,
  intent: HostIntent,
  now: number,
): MachineResult {
  const s: RoomState = { ...state, serverNow: now };
  const slide = currentSlide(s);

  switch (intent) {
    case "start": {
      if (s.status !== "lobby" || s.phase !== "lobby" || s.slides.length === 0) {
        return { ok: false, reason: "invalid_transition" };
      }
      return advance({ ...s, slideIndex: -1 }, now, false);
    }
    case "lock":
    case "tick": {
      if (s.phase !== "show") return { ok: false, reason: "invalid_transition" };
      if (intent === "tick" && (s.phaseEndsAt === null || now < s.phaseEndsAt)) {
        return { ok: false, reason: "invalid_transition" };
      }
      return {
        ok: true,
        state: { ...s, phase: "locked", phaseEndsAt: null },
        effects: [{ type: "persist" }, { type: "state" }, { type: "timer_clear" }],
      };
    }
    case "reveal": {
      if (s.phase !== "show" && s.phase !== "locked") {
        return { ok: false, reason: "invalid_transition" };
      }
      // Reveal requires a slide type that declares an answer to reveal
      // (revealsAnswer in the slide definition, currently quiz only).
      if (s.slideIndex === null || !(slide && (getReadingSlideDefinition(slide.type)?.revealsAnswer ?? false))) {
        return { ok: false, reason: "invalid_transition" };
      }
      return {
        ok: true,
        state: { ...s, phase: "reveal", phaseEndsAt: null },
        effects: [
          {
            type: "results",
            slideIndex: s.slideIndex,
            fromPhase: s.phase,
            fromSlideId: slide.id,
          },
          { type: "state" },
          { type: "timer_clear" },
        ],
      };
    }
    case "next": {
      if (s.phase === "show" || s.phase === "locked") {
        // Leaving a scored slide type (e.g. quiz) without reveal still
        // emits results: decided by the slide type's `revealOnAdvance` flag.
        const revealOnAdvance = slide ? (getReadingSlideDefinition(slide.type)?.revealOnAdvance ?? false) : false;
        return advance(s, now, revealOnAdvance);
      }
      if (s.phase === "reveal") {
        // After a quiz reveal, go straight to the next slide (which may be a
        // leaderboard slide); no more leaderboard-after-every-slide.
        return advance(s, now, false);
      }
      return { ok: false, reason: "invalid_transition" };
    }
    case "end": {
      if (s.phase === "ended") return { ok: false, reason: "invalid_transition" };
      return {
        ok: true,
        state: { ...s, status: "ended", phase: "ended", phaseEndsAt: null },
        effects: [
          { type: "persist" },
          { type: "state" },
          { type: "timer_clear" },
          { type: "session_ended" },
        ],
      };
    }
  }
}

/** player:answer is accepted only on the current slide while phase is "show". */
export function canAcceptAnswer(state: RoomState, slideId: string): boolean {
  if (state.phase !== "show") return false;
  return currentSlide(state)?.id === slideId;
}

/**
 * True when every participant has answered the current slide. Used by the
 * engine to auto-lock "once" slides (quiz) without waiting for the timer.
 * A room with zero participants never auto-locks.
 */
export function allParticipantsAnswered(participantCount: number, answeredCount: number): boolean {
  return participantCount > 0 && answeredCount >= participantCount;
}
