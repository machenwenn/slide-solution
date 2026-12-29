import type {
  NavigationMode,
  SessionPhase,
  SessionStatus,
  SlideProgress,
} from "./session";
import { getReadingSlideDefinition } from "../slides";
import { hasSlideTimer } from "./timer";

export interface RoomSlideMeta {
  id: string;
  position: number;
  type: string;
  timerSeconds: number | null;
}

export interface RoomState {
  pin: string;
  sessionId: string;
  deckId: string | null;
  status: SessionStatus;
  phase: SessionPhase;
  slideIndex: number | null;
  slides: RoomSlideMeta[];
  serverNow: number;
  phaseEndsAt: number | null;
  startSlideId: string | null;
  navigationRevision: number;
  navigationMode: NavigationMode;
  slideProgress: Record<string, SlideProgress>;
}

export type HostIntent =
  | "start"
  | "next"
  | "previous"
  | "goto"
  | "lock"
  | "reveal"
  | "end"
  | "tick";

export interface NavigationCommand {
  commandId: string;
  payloadHash: string;
}

interface EffectCommand {
  command?: NavigationCommand;
}

export type Effect =
  | { type: "state" }
  | ({
      type: "results";
      slideIndex: number;
      fromPhase: SessionPhase;
      fromSlideId: string;
      fromNavigationRevision: number;
      shownAt?: number;
      readOnly?: boolean;
    } & EffectCommand)
  | { type: "leaderboard" }
  | ({ type: "persist" } & EffectCommand)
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

function emptyProgress(): SlideProgress {
  return {
    visitCount: 0,
    collectionStatus: "closed",
    correctionVisible: false,
    resultsVisible: false,
    phase: "lobby",
    slideState: {},
    slideEvent: null,
    results: null,
    shownAt: null,
  };
}

function progressOf(state: RoomState, slideId: string): SlideProgress {
  return state.slideProgress[slideId] ?? emptyProgress();
}

function withProgress(
  state: RoomState,
  slideId: string,
  progress: SlideProgress,
): RoomState {
  return {
    ...state,
    slideProgress: { ...state.slideProgress, [slideId]: progress },
  };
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

function leaveCurrent(state: RoomState, publishResults: boolean): RoomState {
  const slide = currentSlide(state);
  if (state.slideIndex === null || !slide) return state;
  const previous = progressOf(state, slide.id);
  const definition = getReadingSlideDefinition(slide.type);
  const correctionVisible =
    previous.correctionVisible || publishResults || state.phase === "reveal";
  const resultsVisible =
    previous.resultsVisible ||
    correctionVisible ||
    publishResults ||
    (definition?.liveResults ?? false);
  const phase: SessionPhase =
    correctionVisible || (definition?.liveResults ?? false)
      ? "reveal"
      : state.phase === "locked"
        ? "locked"
        : "show";
  return withProgress(state, slide.id, {
    ...previous,
    collectionStatus: "closed",
    correctionVisible,
    resultsVisible,
    phase,
  });
}

function moveTo(
  base: RoomState,
  targetIndex: number,
  now: number,
  publishResults: boolean,
): MachineResult {
  const leavingSlide = currentSlide(base);
  const leavingEffects: Effect[] = [];
  if (publishResults && base.slideIndex !== null && leavingSlide) {
    leavingEffects.push({
      type: "results",
      slideIndex: base.slideIndex,
      fromPhase: base.phase,
      fromSlideId: leavingSlide.id,
      fromNavigationRevision: base.navigationRevision,
    });
  }
  const leavingState = leaveCurrent(base, publishResults);
  const navigationRevision = base.navigationRevision + 1;
  if (targetIndex === base.slides.length) {
    return {
      ok: true,
      state: {
        ...leavingState,
        serverNow: now,
        status: "running",
        phase: "leaderboard",
        navigationRevision,
        navigationMode: "live",
        phaseEndsAt: null,
      },
      effects: [
        ...leavingEffects,
        ...(publishResults ? [] : [{ type: "persist" } as Effect]),
        { type: "state" },
        { type: "leaderboard" },
        { type: "timer_clear" },
      ],
    };
  }
  const target = base.slides[targetIndex];
  if (!target || targetIndex < 0) return { ok: false, reason: "invalid_transition" };
  const previous = progressOf(leavingState, target.id);
  const returning = previous.visitCount > 0;
  const entered: SlideProgress = returning
    ? { ...previous, visitCount: previous.visitCount + 1, collectionStatus: "closed" }
    : {
        visitCount: 1,
        collectionStatus: "open",
        correctionVisible: false,
        resultsVisible: false,
        phase: "show",
        slideState: {},
        slideEvent: null,
        results: null,
        shownAt: now,
      };
  const timer = returning ? { phaseEndsAt: null, effect: { type: "timer_clear" } as Effect } : timerFor(target, now);
  const state = withProgress(
    {
      ...leavingState,
      serverNow: now,
      status: "running",
      phase: returning ? entered.phase : "show",
      slideIndex: targetIndex,
      navigationRevision,
      navigationMode: returning ? "review" : "live",
      phaseEndsAt: timer.phaseEndsAt,
    },
    target.id,
    entered,
  );
  const effects: Effect[] = [
    ...leavingEffects,
    ...(publishResults ? [] : [{ type: "persist" } as Effect]),
    { type: "state" },
  ];
  if (returning && entered.resultsVisible) {
    effects.push({
      type: "results",
      slideIndex: targetIndex,
      fromPhase: entered.phase,
      fromSlideId: target.id,
      fromNavigationRevision: navigationRevision,
      readOnly: true,
    });
  }
  if (target.type === "leaderboard") effects.push({ type: "leaderboard" });
  effects.push(timer.effect);
  return { ok: true, state, effects };
}

function updateCurrent(
  state: RoomState,
  update: (progress: SlideProgress) => SlideProgress,
): RoomState {
  const slide = currentSlide(state);
  if (!slide) return state;
  return withProgress(state, slide.id, update(progressOf(state, slide.id)));
}

export function applyHostIntent(
  state: RoomState,
  intent: HostIntent,
  now: number,
  targetSlideId?: string,
): MachineResult {
  const s: RoomState = { ...state, serverNow: now };
  const slide = currentSlide(s);

  switch (intent) {
    case "start": {
      if (s.status !== "lobby" || s.phase !== "lobby" || s.slides.length === 0) {
        return { ok: false, reason: "invalid_transition" };
      }
      const targetIndex = s.startSlideId
        ? s.slides.findIndex((candidate) => candidate.id === s.startSlideId)
        : 0;
      if (targetIndex < 0) return { ok: false, reason: "invalid_transition" };
      return moveTo({ ...s, slideIndex: -1 }, targetIndex, now, false);
    }
    case "lock":
    case "tick": {
      if (s.navigationMode !== "live" || s.phase !== "show") {
        return { ok: false, reason: "invalid_transition" };
      }
      if (intent === "tick" && (s.phaseEndsAt === null || now < s.phaseEndsAt)) {
        return { ok: false, reason: "invalid_transition" };
      }
      const next = updateCurrent(s, (progress) => ({
        ...progress,
        phase: "locked",
        collectionStatus: "closed",
      }));
      return {
        ok: true,
        state: {
          ...next,
          phase: "locked",
          phaseEndsAt: null,
          navigationRevision: s.navigationRevision + 1,
        },
        effects: [{ type: "persist" }, { type: "state" }, { type: "timer_clear" }],
      };
    }
    case "reveal": {
      if (s.navigationMode !== "live" || (s.phase !== "show" && s.phase !== "locked")) {
        return { ok: false, reason: "invalid_transition" };
      }
      if (
        s.slideIndex === null ||
        !(slide && (getReadingSlideDefinition(slide.type)?.revealsAnswer ?? false))
      ) {
        return { ok: false, reason: "invalid_transition" };
      }
      const next = updateCurrent(s, (progress) => ({
        ...progress,
        phase: "reveal",
        collectionStatus: "closed",
        correctionVisible: true,
        resultsVisible: true,
      }));
      return {
        ok: true,
        state: {
          ...next,
          phase: "reveal",
          phaseEndsAt: null,
          navigationRevision: s.navigationRevision + 1,
        },
        effects: [
          {
            type: "results",
            slideIndex: s.slideIndex,
            fromPhase: s.phase,
            fromSlideId: slide.id,
            fromNavigationRevision: s.navigationRevision,
          },
          { type: "state" },
          { type: "timer_clear" },
        ],
      };
    }
    case "next": {
      if (
        s.slideIndex === null ||
        s.phase === "lobby" ||
        s.phase === "leaderboard" ||
        s.phase === "ended"
      ) {
        return { ok: false, reason: "invalid_transition" };
      }
      const publishResults =
        s.navigationMode === "live" &&
        (s.phase === "show" || s.phase === "locked") &&
        (slide ? (getReadingSlideDefinition(slide.type)?.revealOnAdvance ?? false) : false);
      return moveTo(s, s.slideIndex + 1, now, publishResults);
    }
    case "previous": {
      if (
        s.slideIndex === null ||
        s.slideIndex <= 0 ||
        s.phase === "lobby" ||
        s.phase === "leaderboard" ||
        s.phase === "ended"
      ) {
        return { ok: false, reason: "invalid_transition" };
      }
      const publishResults =
        s.navigationMode === "live" &&
        s.phase === "locked" &&
        (slide ? (getReadingSlideDefinition(slide.type)?.revealOnAdvance ?? false) : false);
      return moveTo(s, s.slideIndex - 1, now, publishResults);
    }
    case "goto": {
      if (!targetSlideId || s.slideIndex === null || s.phase === "lobby" || s.phase === "ended") {
        return { ok: false, reason: "invalid_transition" };
      }
      const targetIndex = s.slides.findIndex((candidate) => candidate.id === targetSlideId);
      if (targetIndex < 0) return { ok: false, reason: "invalid_transition" };
      if (targetIndex === s.slideIndex) return { ok: true, state: s, effects: [] };
      if (s.phase === "leaderboard") {
        return { ok: false, reason: "invalid_transition" };
      }
      const publishResults =
        s.navigationMode === "live" &&
        s.phase === "locked" &&
        (slide ? (getReadingSlideDefinition(slide.type)?.revealOnAdvance ?? false) : false);
      return moveTo(s, targetIndex, now, publishResults);
    }
    case "end": {
      if (s.phase === "ended") return { ok: false, reason: "invalid_transition" };
      return {
        ok: true,
        state: {
          ...s,
          status: "ended",
          phase: "ended",
          phaseEndsAt: null,
          navigationRevision: s.navigationRevision + 1,
        },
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

export function canAcceptAnswer(
  state: RoomState,
  slideId: string,
  navigationRevision?: number,
): boolean {
  if (state.navigationMode !== "live" || state.phase !== "show") return false;
  if (navigationRevision !== undefined && state.navigationRevision !== navigationRevision) return false;
  return currentSlide(state)?.id === slideId;
}

export function allParticipantsAnswered(participantCount: number, answeredCount: number): boolean {
  return participantCount > 0 && answeredCount >= participantCount;
}
