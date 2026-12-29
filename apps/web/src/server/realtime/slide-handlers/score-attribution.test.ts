import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../db", () => ({
  prisma: {
    $transaction: vi.fn(),
    participant: { findMany: vi.fn() },
  },
}));

import { prisma } from "../../db";
import type { RoomParticipant, RoomRuntime } from "../store";
import {
  applyScoreValues,
  attributeQuizScores,
  ScoreAttributionError,
  ScoreConflictError,
} from "./score-attribution";
import { ScoreTimingError } from "./quiz-scoring";
import type { ResultsContext } from "./types";

const pm = prisma as unknown as { $transaction: ReturnType<typeof vi.fn> };
const SHOWN_AT = 1_800_000_000_000;

type AttributionRow = {
  sessionId: string;
  slideId: string;
  participantId: string;
  points: number;
  total: number;
};

type FakeAnswer = {
  id: string;
  participantId: string;
  slideId: string;
  payload: unknown;
  receivedAt: Date;
  points: number;
};

type FakeParticipant = {
  id: string;
  sessionId: string;
  score: number;
  answers: FakeAnswer[];
};

function participant(id: string, score = 0): RoomParticipant {
  return {
    id,
    displayName: id,
    score,
    reconnectToken: `token-${id}`,
    socketIds: new Set(),
    lastReactAt: 0,
    kickedAt: null,
  };
}

function makeContext(): ResultsContext {
  const room = {
    sessionId: "session-1",
    slideShownAt: SHOWN_AT,
    slideIndex: null,
    slides: [],
    startSlideId: null,
    navigationRevision: 1,
    navigationMode: "live",
    slideProgress: {},
    participants: new Map([
      ["p1", participant("p1")],
      ["p2", participant("p2", 50)],
    ]),
  } as unknown as RoomRuntime;
  return {
    room,
    slide: {
      id: "slide-1",
      position: 0,
      type: "pickanswer",
      timerSeconds: 20,
      data: {
        type: "pickanswer",
        title: "Question",
        question: "2+2?",
        options: ["3", "4"],
        correctIndex: 1,
      },
      imageUrl: null,
    },
    slideIndex: 0,
    answers: [],
    scoreTransition: {
      fromPhase: "locked",
      fromSlideId: "slide-1",
      status: "running",
      phase: "reveal",
      slideIndex: 0,
      phaseEndsAt: null,
      slideShownAt: SHOWN_AT,
      startedAt: SHOWN_AT,
    },
  };
}

function makeHarness() {
  const state = {
    session: { id: "session-1", phase: "locked", currentSlideIndex: 0, navigationRevision: 0 },
    existing: [] as AttributionRow[],
    participants: [
      {
        id: "p1",
        sessionId: "session-1",
        score: 0,
        answers: [{
          id: "answer-1",
          participantId: "p1",
          slideId: "slide-1",
          payload: { optionIndex: 1 },
          receivedAt: new Date(SHOWN_AT + 5_000),
          points: 0,
        }],
      },
      { id: "p2", sessionId: "session-1", score: 50, answers: [] },
    ] as FakeParticipant[],
  };
  const tx = {
    $queryRaw: vi.fn(() => Promise.resolve([state.session])),
    scoreAttribution: {
      findMany: vi.fn(() => Promise.resolve(state.existing)),
      createMany: vi.fn((args: { data: AttributionRow[] }) => {
        state.existing.push(...args.data.map((row) => ({ ...row })));
        return Promise.resolve({ count: args.data.length });
      }),
    },
    sessionSlide: {
      findFirst: vi.fn(() => Promise.resolve({ id: "slide-1" })),
    },
    participant: {
      findMany: vi.fn(() => Promise.resolve(state.participants)),
      update: vi.fn((args: { where: { id: string }; data: { score: number } }) => {
        const row = state.participants.find((p) => p.id === args.where.id);
        if (row) row.score = args.data.score;
        return Promise.resolve(row);
      }),
    },
    answer: {
      update: vi.fn((args: { where: { id: string }; data: { points: number } }) => {
        const answer = state.participants.flatMap((p) => p.answers)
          .find((a) => a.id === args.where.id);
        if (answer) answer.points = args.data.points;
        return Promise.resolve(answer);
      }),
    },
    gameSession: { update: vi.fn().mockResolvedValue({}) },
    sessionCommand: { create: vi.fn().mockResolvedValue({}) },
  };
  return { state, tx };
}

function useTransaction(tx: unknown) {
  pm.$transaction.mockImplementation((callback: (tx: unknown) => unknown) =>
    Promise.resolve(callback(tx)),
  );
}

const isCorrect = (answer: { payload: unknown }) =>
  (answer.payload as { optionIndex?: number }).optionIndex === 1;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("attributeQuizScores", () => {
  it("scores 875 at five seconds, records an absent zero and replays acquired totals", async () => {
    const { state, tx } = makeHarness();
    useTransaction(tx);
    const ctx = makeContext();

    const first = await attributeQuizScores(ctx, isCorrect);

    expect(first).toEqual({
      p1: { points: 875, total: 875 },
      p2: { points: 0, total: 50 },
    });
    expect(state.existing).toHaveLength(2);
    expect(state.existing.find((row) => row.participantId === "p2")?.points).toBe(0);
    expect(state.participants[0]?.answers[0]?.points).toBe(875);
    expect(tx.gameSession.update).toHaveBeenCalledWith({
      where: { id: "session-1" },
      data: {
        status: "running",
        phase: "reveal",
        currentSlideIndex: 0,
        phaseEndsAt: null,
        slideShownAt: new Date(SHOWN_AT),
        startedAt: new Date(SHOWN_AT),
        startSlideId: null,
        navigationRevision: 1,
        navigationMode: "live",
        slideProgress: {},
      },
    });
    applyScoreValues(ctx.room, first);
    expect(ctx.room.participants.get("p1")?.score).toBe(875);
    expect(ctx.room.participants.get("p2")?.score).toBe(50);

    const replay = await attributeQuizScores(ctx, isCorrect);

    expect(replay).toEqual(first);
    expect(tx.scoreAttribution.createMany).toHaveBeenCalledTimes(1);
    expect(tx.participant.findMany).toHaveBeenCalledTimes(1);
    expect(tx.gameSession.update).toHaveBeenCalledTimes(1);
  });

  it("allows only one attribution when two calls race", async () => {
    const { state, tx } = makeHarness();
    let tail = Promise.resolve();
    pm.$transaction.mockImplementation((callback: (tx: unknown) => unknown) => {
      const run = tail.then(() => callback(tx));
      tail = run.then(() => undefined, () => undefined);
      return run;
    });
    const ctx = makeContext();

    const [first, second] = await Promise.all([
      attributeQuizScores(ctx, isCorrect),
      attributeQuizScores(ctx, isCorrect),
    ]);

    expect(first).toEqual(second);
    expect(first.p1).toEqual({ points: 875, total: 875 });
    expect(tx.scoreAttribution.createMany).toHaveBeenCalledTimes(1);
    expect(state.existing).toHaveLength(2);
  });

  it("awards 500 without a timer even when no time origin exists", async () => {
    const { tx } = makeHarness();
    useTransaction(tx);
    const ctx = makeContext();
    ctx.slide.timerSeconds = null;
    ctx.room.slideShownAt = null;
    if (!ctx.scoreTransition) throw new Error("Missing score transition");
    ctx.scoreTransition.slideShownAt = null;

    await expect(attributeQuizScores(ctx, isCorrect)).resolves.toMatchObject({
      p1: { points: 500, total: 500 },
    });
  });

  it("blocks an uncertain timed origin before opening a transaction", async () => {
    const ctx = makeContext();
    ctx.room.slideShownAt = null;

    await expect(attributeQuizScores(ctx, isCorrect)).rejects.toBeInstanceOf(ScoreTimingError);
    expect(pm.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a stale phase without writing attributions", async () => {
    const { state, tx } = makeHarness();
    state.session.phase = "show";
    useTransaction(tx);

    await expect(attributeQuizScores(makeContext(), isCorrect)).rejects.toBeInstanceOf(ScoreConflictError);
    expect(tx.scoreAttribution.createMany).not.toHaveBeenCalled();
    expect(tx.gameSession.update).not.toHaveBeenCalled();
  });

  it("surfaces a persistence failure before the transition write", async () => {
    const { tx } = makeHarness();
    tx.participant.update.mockImplementationOnce(() => Promise.reject(new Error("write failed")));
    useTransaction(tx);

    await expect(attributeQuizScores(makeContext(), isCorrect)).rejects.toBeInstanceOf(ScoreAttributionError);
    expect(tx.gameSession.update).not.toHaveBeenCalled();
  });
});
