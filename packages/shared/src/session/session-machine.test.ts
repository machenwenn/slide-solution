import { describe, expect, it } from "vitest";
import {
  applyHostIntent,
  allParticipantsAnswered,
  canAcceptAnswer,
  currentSlide,
  type RoomState,
} from "./session-machine";

const NOW = 1_000_000;

function room(overrides: Partial<RoomState> = {}): RoomState {
  return {
    pin: "123456",
    sessionId: "sess1",
    deckId: "deck1",
    status: "lobby",
    phase: "lobby",
    slideIndex: null,
    slides: [
      { id: "s0", position: 0, type: "pickanswer", timerSeconds: 30 },
      { id: "s1", position: 1, type: "content", timerSeconds: null },
    ],
    serverNow: NOW,
    phaseEndsAt: null,
    ...overrides,
  };
}

describe("applyHostIntent", () => {
  it("start: lobby -> show first slide with timer", () => {
    const r = applyHostIntent(room(), "start", NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.phase).toBe("show");
    expect(r.state.status).toBe("running");
    expect(r.state.slideIndex).toBe(0);
    expect(r.state.phaseEndsAt).toBe(NOW + 30_000);
    expect(r.effects).toContainEqual({ type: "timer", endsAt: NOW + 30_000 });
  });

  it("start ignores a legacy content duration and never auto-locks it", () => {
    const content = room({
      slides: [{ id: "content", position: 0, type: "content", timerSeconds: 30 }],
    });
    const started = applyHostIntent(content, "start", NOW);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.state.phaseEndsAt).toBeNull();
    expect(started.effects).toContainEqual({ type: "timer_clear" });
    expect(applyHostIntent(started.state, "tick", NOW + 30_000).ok).toBe(false);
  });

  it("start is rejected when already running or deck empty", () => {
    expect(applyHostIntent(room({ status: "running", phase: "show" }), "start", NOW).ok).toBe(false);
    expect(applyHostIntent(room({ slides: [] }), "start", NOW).ok).toBe(false);
  });

  it("lock: show -> locked and clears timer", () => {
    const started = applyHostIntent(room(), "start", NOW);
    if (!started.ok) throw new Error("start failed");
    const r = applyHostIntent(started.state, "lock", NOW + 5000);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.phase).toBe("locked");
    expect(r.state.phaseEndsAt).toBeNull();
    expect(r.effects).toContainEqual({ type: "timer_clear" });
  });

  it("tick auto-locks only after the deadline", () => {
    const started = applyHostIntent(room(), "start", NOW);
    if (!started.ok) throw new Error("start failed");
    expect(applyHostIntent(started.state, "tick", NOW + 29_999).ok).toBe(false);
    const r = applyHostIntent(started.state, "tick", NOW + 30_000);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.state.phase).toBe("locked");
  });

  it("reveal: show|locked -> reveal with results effect (quiz slide)", () => {
    const started = applyHostIntent(room(), "start", NOW);
    if (!started.ok) throw new Error("start failed");
    const r = applyHostIntent(started.state, "reveal", NOW + 1000);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.phase).toBe("reveal");
    expect(r.effects).toContainEqual(expect.objectContaining({ type: "results", slideIndex: 0 }));
  });

  it("reveal is rejected from lobby and on slides without revealsAnswer", () => {
    expect(applyHostIntent(room(), "reveal", NOW).ok).toBe(false);
    // room's slide 1 is content (revealsAnswer: false): reveal must be rejected there
    const onContent = room({ status: "running", phase: "show", slideIndex: 1, phaseEndsAt: null });
    expect(applyHostIntent(onContent, "reveal", NOW).ok).toBe(false);
  });

  it("reveal is accepted on all question types with revealsAnswer (quiz category)", () => {
    for (const type of ["pickanswer", "truefalse", "shortanswer", "correctorder", "matchpairs"]) {
      const onSlide = room({
        status: "running",
        phase: "show",
        slideIndex: 0,
        slides: [{ id: "s0", position: 0, type, timerSeconds: 30 }],
        phaseEndsAt: null,
      });
      const r = applyHostIntent(onSlide, "reveal", NOW);
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.state.phase).toBe("reveal");
        expect(r.effects).toContainEqual(expect.objectContaining({ type: "results", slideIndex: 0 }));
      }
    }
  });

  it("next from show emits results on question types (quiz category) with revealOnAdvance", () => {
    for (const type of ["pickanswer", "truefalse", "shortanswer", "correctorder", "matchpairs"]) {
      const onSlide = room({
        status: "running",
        phase: "show",
        slideIndex: 0,
        slides: [
          { id: "s0", position: 0, type, timerSeconds: 30 },
          { id: "s1", position: 1, type: "content", timerSeconds: null },
        ],
        phaseEndsAt: null,
      });
      const r = applyHostIntent(onSlide, "next", NOW + 1000);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.effects).toContainEqual(expect.objectContaining({ type: "results", slideIndex: 0 }));
    }
  });

  it("next: reveal -> straight to the next slide show (no results phase)", () => {
    let s = applyHostIntent(room(), "start", NOW);
    if (!s.ok) throw new Error("start failed");
    s = applyHostIntent(s.state, "reveal", NOW + 1000);
    if (!s.ok) throw new Error("reveal failed");
    const toNext = applyHostIntent(s.state, "next", NOW + 2000);
    expect(toNext.ok).toBe(true);
    if (!toNext.ok) return;
    expect(toNext.state.phase).toBe("show");
    expect(toNext.state.slideIndex).toBe(1);
    // content slide has no timer
    expect(toNext.state.phaseEndsAt).toBeNull();
  });

  it("next into a leaderboard slide emits the leaderboard event", () => {
    const deck = room({
      status: "running",
      phase: "show",
      slideIndex: 0,
      phaseEndsAt: null,
      slides: [
        { id: "s0", position: 0, type: "pickanswer", timerSeconds: 30 },
        { id: "s1", position: 1, type: "leaderboard", timerSeconds: null },
        { id: "s2", position: 2, type: "content", timerSeconds: null },
      ],
    });
    const r = applyHostIntent(deck, "next", NOW + 1000);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.slideIndex).toBe(1);
    expect(r.effects).toContainEqual({ type: "leaderboard" });
    // leaving the quiz still emits its results exactly once (scoring)
    const resultsEffects = r.effects.filter((e) => e.type === "results");
    expect(resultsEffects).toEqual([
      expect.objectContaining({ type: "results", slideIndex: 0, fromSlideId: "s0" }),
    ]);
  });

  it("leaving a leaderboard slide emits nothing", () => {
    const deck = room({
      status: "running",
      phase: "show",
      slideIndex: 1,
      phaseEndsAt: null,
      slides: [
        { id: "s0", position: 0, type: "pickanswer", timerSeconds: 30 },
        { id: "s1", position: 1, type: "leaderboard", timerSeconds: null },
        { id: "s2", position: 2, type: "content", timerSeconds: null },
      ],
    });
    const r = applyHostIntent(deck, "next", NOW + 1000);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.slideIndex).toBe(2);
    expect(r.effects.find((e) => e.type === "results")).toBeUndefined();
    expect(r.effects.find((e) => e.type === "leaderboard")).toBeUndefined();
  });

  it("next on the last slide goes to the final leaderboard phase", () => {
    const s = applyHostIntent(room({ phase: "reveal", status: "running", slideIndex: 1 }), "next", NOW);
    expect(s.ok).toBe(true);
    if (!s.ok) return;
    expect(s.state.phase).toBe("leaderboard");
    expect(s.effects).toContainEqual({ type: "leaderboard" });
  });

  it("next from show on a quiz slide scores it (results effect) then advances", () => {
    const started = applyHostIntent(room(), "start", NOW);
    if (!started.ok) throw new Error("start failed");
    const r = applyHostIntent(started.state, "next", NOW + 1000);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.effects).toContainEqual(expect.objectContaining({ type: "results", slideIndex: 0 }));
    expect(r.state.slideIndex).toBe(1);
  });

  it("next from show on a content slide does not emit results", () => {
    const s0 = applyHostIntent(room({ status: "running", phase: "show", slideIndex: 1, phaseEndsAt: null }), "next", NOW);
    expect(s0.ok).toBe(true);
    if (!s0.ok) return;
    expect(s0.state.phase).toBe("leaderboard");
    expect(s0.effects.find((e) => e.type === "results")).toBeUndefined();
  });

  it("end: any phase -> ended with session_ended effect", () => {
    const r = applyHostIntent(room(), "end", NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.phase).toBe("ended");
    expect(r.state.status).toBe("ended");
    expect(r.effects).toContainEqual({ type: "session_ended" });
    expect(applyHostIntent(r.state, "end", NOW).ok).toBe(false);
  });
});

describe("canAcceptAnswer", () => {
  it("accepts only on the current slide during show", () => {
    const started = applyHostIntent(room(), "start", NOW);
    if (!started.ok) throw new Error("start failed");
    const s = started.state;
    expect(canAcceptAnswer(s, "s0")).toBe(true);
    expect(canAcceptAnswer(s, "s1")).toBe(false);
    const locked = applyHostIntent(s, "lock", NOW + 1);
    if (!locked.ok) throw new Error("lock failed");
    expect(canAcceptAnswer(locked.state, "s0")).toBe(false);
    expect(canAcceptAnswer(room(), "s0")).toBe(false);
  });
});

describe("allParticipantsAnswered", () => {
  it("true only when every participant answered (and the room is not empty)", () => {
    expect(allParticipantsAnswered(0, 0)).toBe(false);
    expect(allParticipantsAnswered(2, 1)).toBe(false);
    expect(allParticipantsAnswered(2, 2)).toBe(true);
    expect(allParticipantsAnswered(2, 3)).toBe(true);
    expect(allParticipantsAnswered(1, 1)).toBe(true);
  });
});

describe("currentSlide", () => {
  it("returns the slide at slideIndex or null", () => {
    expect(currentSlide(room())).toBeNull();
    expect(currentSlide(room({ slideIndex: 1 }))?.id).toBe("s1");
    expect(currentSlide(room({ slideIndex: 99 }))).toBeNull();
  });
});
