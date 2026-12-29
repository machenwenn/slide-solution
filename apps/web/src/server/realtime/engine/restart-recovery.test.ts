import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Server, Socket } from "socket.io";

// Restart-recovery tests: the production boot path (server.mts) rebuilds every
// non-ended session from Postgres via recoverRooms() and re-arms slide timers
// via resumeRoomTimers(). These tests simulate a process restart by dropping
// the in-memory room (removeRoom) and rebuilding it from a fake Postgres, then
// assert that answers, timer, phase and scores survive — and that a reveal
// cannot be applied twice (no double point attribution).
//
// The fake Prisma below is a plain in-memory row store implementing exactly
// the queries the realtime store/engine issue; engine writes go through it,
// so the "restart" reads back what the real code persisted.

const fake = vi.hoisted(() => {
  interface SlideRow {
    id: string;
    position: number;
    type: string;
    timerSeconds: number | null;
    data: unknown;
    imageUrl: string | null;
  }
  interface SessionRow {
    id: string;
    pin: string;
    deckId: string;
    status: string;
    phase: string;
    currentSlideIndex: number;
    phaseEndsAt: Date | null;
    slideShownAt: Date | null;
    startedAt: Date | null;
    endedAt: Date | null;
    startSlideId: string | null;
    navigationRevision: number;
    navigationMode: string;
    slideProgress: Record<string, unknown>;
    hostId: string;
    deckTitle: string;
    slides: SlideRow[];
  }
  interface ParticipantRow {
    id: string;
    sessionId: string;
    displayName: string;
    score: number;
    reconnectToken: string;
    kickedAt: Date | null;
    lastSeenAt: Date | null;
    rejoinCount: number;
    lastRejoinAt: Date | null;
  }
  interface AnswerRow {
    id: string;
    participantId: string;
    slideId: string;
    payload: unknown;
    receivedAt: Date;
    points: number;
  }

  interface ScoreAttributionRow {
    sessionId: string;
    slideId: string;
    participantId: string;
    points: number;
    total: number;
  }

  const state = {
    sessions: [] as SessionRow[],
    participants: [] as ParticipantRow[],
    answers: [] as AnswerRow[],
    scoreAttributions: [] as ScoreAttributionRow[],
    seq: 0,
  };

  function applyData(row: Record<string, unknown>, data: Record<string, unknown>): void {
    for (const [k, v] of Object.entries(data)) {
      if (v !== null && typeof v === "object" && "increment" in v) {
        row[k] = ((row[k] as number | undefined) ?? 0) + (v as { increment: number }).increment;
      } else {
        row[k] = v;
      }
    }
  }

  // Methods are sync functions returning promises (the real client is async);
  // no `async` keyword so the lint rule require-await stays happy.
  const prisma = {
    gameSession: {
      findUnique: (args: { where: { id: string }; include?: { slides?: unknown } }) => {
        const s = state.sessions.find((x) => x.id === args.where.id);
        if (!s) return Promise.resolve(null);
        if (args.include?.slides) {
          return Promise.resolve({ ...s, slides: [...s.slides].sort((a, b) => a.position - b.position) });
        }
        return Promise.resolve({ ...s });
      },
      findFirst: (args: {
        where: { pin: string; status?: { not?: string } | string };
      }) => {
        const status = args.where.status;
        const matches = state.sessions.filter((x) =>
          x.pin === args.where.pin &&
          (typeof status === "string" ? x.status === status : !status?.not || x.status !== status.not),
        );
        matches.sort((a, b) => (a.id < b.id ? 1 : -1));
        return Promise.resolve(matches[0] ? { id: matches[0].id } : null);
      },
      findMany: (args: { where?: { status?: { not?: string } } }) => {
        const not = args.where?.status?.not;
        return Promise.resolve(state.sessions.filter((x) => x.status !== not).map((x) => ({ id: x.id })));
      },
      update: (args: { where: { id: string }; data: Record<string, unknown> }) => {
        const s = state.sessions.find((x) => x.id === args.where.id);
        if (s) applyData(s as unknown as Record<string, unknown>, args.data);
        return Promise.resolve({});
      },
    },
    sessionSlide: {
      findFirst: (args: { where: { sessionId: string; position: number } }) => {
        const session = state.sessions.find((s) => s.id === args.where.sessionId);
        const slide = session?.slides.find((s) => s.position === args.where.position);
        return Promise.resolve(slide ? { id: slide.id } : null);
      },
    },
    scoreAttribution: {
      findMany: (args: { where: { sessionId: string; slideId: string } }) =>
        Promise.resolve(state.scoreAttributions.filter((a) =>
          a.sessionId === args.where.sessionId && a.slideId === args.where.slideId,
        )),
      createMany: (args: { data: ScoreAttributionRow[] }) => {
        for (const row of args.data) {
          if (!state.scoreAttributions.some((a) =>
            a.sessionId === row.sessionId &&
            a.slideId === row.slideId &&
            a.participantId === row.participantId
          )) {
            state.scoreAttributions.push({ ...row });
          }
        }
        return Promise.resolve({ count: args.data.length });
      },
    },
    participant: {
      findMany: (args: {
        where: { sessionId: string };
        include?: { answers?: { where: { slideId: string } } };
      }) => {
        const participants = state.participants.filter((p) => p.sessionId === args.where.sessionId);
        if (!args.include?.answers) return Promise.resolve(participants);
        const slideId = args.include.answers.where.slideId;
        return Promise.resolve(participants.map((p) => ({
          ...p,
          answers: state.answers.filter((a) => a.participantId === p.id && a.slideId === slideId),
        })));
      },
      findUnique: (args: {
        where: { id?: string; reconnectToken?: string };
        include?: { session?: unknown };
      }) => {
        const p = args.where.reconnectToken
          ? state.participants.find((x) => x.reconnectToken === args.where.reconnectToken)
          : state.participants.find((x) => x.id === args.where.id);
        if (!p) return Promise.resolve(null);
        if (args.include?.session) {
          const s = state.sessions.find((x) => x.id === p.sessionId);
          return Promise.resolve({
            ...p,
            session: s ? { id: s.id, pin: s.pin, status: s.status, endedAt: s.endedAt } : null,
          });
        }
        return Promise.resolve({ ...p });
      },
      create: (args: {
        data: { sessionId: string; displayName: string; reconnectToken: string };
      }) => {
        const row: ParticipantRow = {
          id: `p${++state.seq}`,
          score: 0,
          kickedAt: null,
          lastSeenAt: null,
          rejoinCount: 0,
          lastRejoinAt: null,
          ...args.data,
        };
        state.participants.push(row);
        return Promise.resolve({ ...row });
      },
      update: (args: { where: { id: string }; data: Record<string, unknown> }) => {
        const p = state.participants.find((x) => x.id === args.where.id);
        if (p) applyData(p as unknown as Record<string, unknown>, args.data);
        return Promise.resolve({});
      },
      updateMany: (args: {
        where: { id: string; sessionId: string; reconnectToken: string };
        data: Record<string, unknown>;
      }) => {
        const p = state.participants.find((x) =>
          x.id === args.where.id &&
          x.sessionId === args.where.sessionId &&
          x.reconnectToken === args.where.reconnectToken,
        );
        if (p) applyData(p as unknown as Record<string, unknown>, args.data);
        return Promise.resolve({ count: p ? 1 : 0 });
      },
      count: (args: { where: { sessionId: string } }) => Promise.resolve(
        state.participants.filter((p) => p.sessionId === args.where.sessionId).length,
      ),
      delete: (args: { where: { id: string } }) => {
        const index = state.participants.findIndex((p) => p.id === args.where.id);
        if (index >= 0) state.participants.splice(index, 1);
        return Promise.resolve({});
      },
    },
    answer: {
      findMany: (args: { where: { participant: { sessionId: string } } }) => {
        const sessionId = args.where.participant.sessionId;
        const pids = new Set(
          state.participants.filter((p) => p.sessionId === sessionId).map((p) => p.id),
        );
        return Promise.resolve(state.answers.filter((a) => pids.has(a.participantId)));
      },
      create: (args: { data: Omit<AnswerRow, "id" | "points"> }) => {
        const row: AnswerRow = {
          id: `a${++state.seq}`,
          points: 0,
          ...args.data,
        };
        state.answers.push(row);
        return Promise.resolve({ ...row });
      },
      update: (args: {
        where: {
          id?: string;
          participantId_slideId?: { participantId: string; slideId: string };
        };
        data: Record<string, unknown>;
      }) => {
        const compound = args.where.participantId_slideId;
        const a = state.answers.find((x) => args.where.id
          ? x.id === args.where.id
          : x.participantId === compound?.participantId && x.slideId === compound?.slideId,
        );
        if (a) applyData(a as unknown as Record<string, unknown>, args.data);
        return Promise.resolve({});
      },
    },
    reaction: { create: () => Promise.resolve({}) },
    user: { findUnique: () => Promise.resolve(null) },
    $queryRaw: (...args: unknown[]) => {
      const sessionId = args[1];
      const session = state.sessions.find((s) => s.id === sessionId);
      return Promise.resolve(session ? [{
        id: session.id,
        status: session.status,
        phase: session.phase,
        currentSlideIndex: session.currentSlideIndex,
        navigationRevision: session.navigationRevision,
      }] : []);
    },
    $transaction: (ops: unknown) => {
      if (typeof ops === "function") {
        return Promise.resolve().then(() => (ops as (tx: unknown) => unknown)(prisma));
      }
      return Promise.resolve(Array.isArray(ops) ? Promise.all(ops) : ops);
    },
  };

  return { state, prisma };
});

vi.mock("../../db", () => ({ prisma: fake.prisma }));

import { SOCKET_EVENTS } from "@slide-solution/shared";
import {
  getOrLoadOpenRoomByPin,
  getRoom,
  listRooms,
  recoverRooms,
  removeRoom,
  type RoomRuntime,
} from "../store";
import { applyIntent } from "./session-engine";
import { handleAnswer } from "./answer-service";
import { handlePlayerJoin, handlePlayerRejoin } from "./player-controller";
import { resumeRoomTimers } from "./timer-service";

const PIN = "424242";

const QUIZ_DATA = {
  type: "pickanswer",
  title: "Q1",
  question: "2+2?",
  options: ["3", "4"],
  correctIndex: 1,
};
const QUIZ_DATA_2 = { ...QUIZ_DATA, title: "Q2", question: "3+3?" };

type IoSpy = Server & { emit: ReturnType<typeof vi.fn> };

function fakeIo(): IoSpy {
  const emit = vi.fn();
  const roomEmitter = { emit, except: () => ({ emit }) };
  return {
    to: () => roomEmitter,
    sockets: { sockets: new Map() },
    emit,
  } as unknown as IoSpy;
}

function fakeSocket(id: string): { socket: Socket; join: ReturnType<typeof vi.fn> } {
  const join = vi.fn().mockResolvedValue(undefined);
  const socket = {
    id,
    data: {},
    handshake: { headers: {}, address: "127.0.0.1" },
    join,
    leave: vi.fn(),
  } as unknown as Socket;
  return { socket, join };
}

type Ack = { ok: boolean; reason?: string; reconnectToken?: string };
const ackOf = (cb: ReturnType<typeof vi.fn>): Ack | undefined =>
  cb.mock.calls[0]?.[0] as Ack | undefined;

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

/** Polls until cond() holds; robust against event-loop lag on slow CI runners. */
async function waitFor(cond: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timeout");
    await sleep(25);
  }
}

function seedSession() {
  fake.state.sessions.push({
    id: "sess1",
    pin: PIN,
    deckId: "deck1",
    status: "lobby",
    phase: "lobby",
    currentSlideIndex: 0,
    phaseEndsAt: null,
    slideShownAt: null,
    startedAt: null,
    endedAt: null,
    startSlideId: null,
    navigationRevision: 0,
    navigationMode: "live",
    slideProgress: {},
    hostId: "user1",
    deckTitle: "Deck",
    slides: [
      { id: "slide1", position: 0, type: "pickanswer", timerSeconds: 30, data: QUIZ_DATA, imageUrl: null },
      { id: "slide2", position: 1, type: "pickanswer", timerSeconds: 30, data: QUIZ_DATA_2, imageUrl: null },
    ],
  });
}

/** The production boot sequence: rebuild rooms from Postgres, re-arm timers. */
async function simulateRestart(): Promise<RoomRuntime> {
  removeRoom("sess1"); // process death: in-memory room (and its timer) is gone
  const recovered = await recoverRooms();
  expect(recovered).toBe(1);
  const room = getRoom("sess1");
  if (!room) throw new Error("room not recovered");
  resumeRoomTimers(fakeIo());
  return room;
}

async function loadRoom(): Promise<RoomRuntime> {
  const room = await getOrLoadOpenRoomByPin(PIN);
  if (!room) throw new Error("room not loaded");
  return room;
}

function sessionRow() {
  const s = fake.state.sessions[0];
  if (!s) throw new Error("session row missing");
  return s;
}

function participantRow(id: string) {
  const p = fake.state.participants.find((x) => x.id === id);
  if (!p) throw new Error(`participant row missing: ${id}`);
  return p;
}

function answerRow(participantId: string) {
  const a = fake.state.answers.find((x) => x.participantId === participantId);
  if (!a) throw new Error(`answer row missing: ${participantId}`);
  return a;
}

function answerInput(room: RoomRuntime, slideId: string, optionIndex: number) {
  return {
    slideId,
    navigationRevision: room.navigationRevision,
    payload: { optionIndex },
  };
}

function roomParticipant(room: RoomRuntime, id: string) {
  const p = room.participants.get(id);
  if (!p) throw new Error(`room participant missing: ${id}`);
  return p;
}

async function joinPlayer(io: Server, socketId: string, name: string) {
  const { socket } = fakeSocket(socketId);
  const cb = vi.fn();
  await handlePlayerJoin(io, socket, { pin: PIN, displayName: name }, cb);
  const ack = ackOf(cb);
  if (!ack?.ok) throw new Error(`join failed: ${JSON.stringify(ack)}`);
  return { socket, participantId: (socket.data as { participantId: string }).participantId };
}

async function rejoinPlayer(io: Server, room: RoomRuntime, socketId: string, participantId: string) {
  const { socket } = fakeSocket(socketId);
  const cb = vi.fn();
  await handlePlayerRejoin(
    io,
    socket,
    { pin: PIN, reconnectToken: roomParticipant(room, participantId).reconnectToken },
    cb,
  );
  const ack = ackOf(cb);
  if (!ack?.ok) throw new Error(`rejoin failed: ${JSON.stringify(ack)}`);
  return { socket };
}

function resultsEmits(io: IoSpy) {
  return io.emit.mock.calls.filter((c) => c[0] === SOCKET_EVENTS.RESULTS);
}

function scoreSetCalls(spy: { mock: { calls: unknown[][] } }) {
  return spy.mock.calls.filter(
    (c) => typeof (c[0] as { data?: { score?: unknown } }).data?.score === "number",
  );
}

beforeEach(() => {
  for (const room of listRooms()) removeRoom(room.sessionId);
  fake.state.sessions.length = 0;
  fake.state.participants.length = 0;
  fake.state.answers.length = 0;
  fake.state.scoreAttributions.length = 0;
  fake.state.seq = 0;
  vi.restoreAllMocks();
});

describe("restart during the vote (phase show)", () => {
  it("recovers phase, slide, timer deadline, answers and scores from Postgres", async () => {
    const io = fakeIo();
    seedSession();
    const room = await loadRoom();
    const j1 = await joinPlayer(io, "s1", "Alice");
    await joinPlayer(io, "s2", "Bob");
    await applyIntent(io, room, "start");
    const cb = vi.fn();
    await handleAnswer(io, j1.socket, answerInput(room, "slide1", 1), cb);
    expect(ackOf(cb)?.ok).toBe(true);
    const persistedEndsAt = sessionRow().phaseEndsAt;
    if (!persistedEndsAt) throw new Error("phaseEndsAt not persisted");

    const room2 = await simulateRestart();

    expect(room2.phase).toBe("show");
    expect(room2.slideIndex).toBe(0);
    expect(room2.phaseEndsAt).toBe(persistedEndsAt.getTime());
    expect(room2.timerHandle).not.toBeNull(); // timer re-armed by resumeRoomTimers
    const answers = room2.answers.get("slide1");
    expect(answers?.size).toBe(1);
    expect(answers?.get(j1.participantId)?.payload).toEqual({ optionIndex: 1 });
    expect(room2.participants.size).toBe(2);
    for (const p of room2.participants.values()) expect(p.score).toBe(0);
  });

  it("locks the slide when the persisted timer expires after the restart", async () => {
    const io = fakeIo();
    seedSession();
    const room = await loadRoom();
    await applyIntent(io, room, "start");
    // Persist a timer deadline that is about to expire.
    const endsAt = Date.now() + 80;
    room.phaseEndsAt = endsAt;
    sessionRow().phaseEndsAt = new Date(endsAt);

    const room2 = await simulateRestart();
    expect(room2.phase).toBe("show");
    expect(room2.timerHandle).not.toBeNull();

    // The re-armed timer fires "tick" at the persisted deadline (setTimeout
    // callbacks can lag under CI CPU contention, so poll instead of a fixed
    // sleep). 10s poll budget: the deadline itself is +80ms, the rest only
    // covers event-loop lag on heavily loaded runners — the assertion is
    // unchanged. The explicit vitest timeout must stay ABOVE the poll budget:
    // the default 5s killed this test on loaded runners before the poll could
    // finish (observed on the dev post-merge run of PR #45).
    await waitFor(() => getRoom("sess1")?.phase === "locked", 10_000);
    expect(getRoom("sess1")?.phase).toBe("locked");
    expect(sessionRow().phase).toBe("locked"); // persisted by the tick effect
    expect(sessionRow().phaseEndsAt).toBeNull();
  }, 15_000);

  it("keeps accepting answers on the current slide, enforces pre-restart duplicates, then auto-locks", async () => {
    const io = fakeIo();
    seedSession();
    const room = await loadRoom();
    const j1 = await joinPlayer(io, "s1", "Alice");
    const j2 = await joinPlayer(io, "s2", "Bob");
    await applyIntent(io, room, "start");
    const cb1 = vi.fn();
    await handleAnswer(io, j1.socket, answerInput(room, "slide1", 1), cb1);
    expect(ackOf(cb1)?.ok).toBe(true);
    const answerRowsBefore = fake.state.answers.length;

    const room2 = await simulateRestart();

    // Rejoin restores the socket attachment with the persisted identity.
    const r1 = await rejoinPlayer(io, room2, "s1b", j1.participantId);
    await rejoinPlayer(io, room2, "s2b", j2.participantId);

    // A pre-restart answer is still a duplicate after the restart.
    const dupCb = vi.fn();
    await handleAnswer(io, r1.socket, answerInput(room2, "slide1", 0), dupCb);
    expect(ackOf(dupCb)).toEqual({ ok: false, reason: "duplicate" });
    expect(fake.state.answers.length).toBe(answerRowsBefore);

    // A new answer on the current slide is accepted and persisted...
    const cb2 = vi.fn();
    const r2 = await rejoinPlayer(io, room2, "s2c", j2.participantId);
    await handleAnswer(io, r2.socket, answerInput(room2, "slide1", 0), cb2);
    expect(ackOf(cb2)?.ok).toBe(true);
    expect(fake.state.answers.length).toBe(answerRowsBefore + 1);
    expect(room2.answers.get("slide1")?.get(j2.participantId)?.payload).toEqual({ optionIndex: 0 });
    // ...and with every active participant answered, the once-slide auto-locks.
    expect(room2.phase).toBe("locked");
  });
});

describe("restart after lock (phase locked)", () => {
  it("preserves phase and answers, rejects new answers, and reveal scores exactly once", async () => {
    const io = fakeIo();
    seedSession();
    const room = await loadRoom();
    const j1 = await joinPlayer(io, "s1", "Alice");
    const j2 = await joinPlayer(io, "s2", "Bob"); // stays silent so the slide does not auto-lock
    await applyIntent(io, room, "start");
    const cbA = vi.fn();
    await handleAnswer(io, j1.socket, answerInput(room, "slide1", 1), cbA);
    expect(ackOf(cbA)?.ok).toBe(true);
    expect(room.phase).toBe("show"); // not auto-locked: Bob has not answered
    expect(await applyIntent(io, room, "lock")).toBe(true);
    expect(sessionRow().phase).toBe("locked");

    const updateSpy = vi.spyOn(fake.prisma.participant, "update");
    const room2 = await simulateRestart();
    expect(room2.phase).toBe("locked");
    expect(room2.phaseEndsAt).toBeNull();
    expect(room2.timerHandle).toBeNull(); // no timer to re-arm in locked
    expect(room2.answers.get("slide1")?.size).toBe(1);

    // Answers are refused while locked, even after a restart.
    const r1 = await rejoinPlayer(io, room2, "s1b", j1.participantId);
    const ansCb = vi.fn();
    await handleAnswer(io, r1.socket, answerInput(room2, "slide1", 0), ansCb);
    expect(ackOf(ansCb)).toEqual({ ok: false, reason: "locked" });
    expect(fake.state.answers.length).toBe(1);

    // Reveal after the restart scores each answer exactly once.
    expect(await applyIntent(io, room2, "reveal")).toBe(true);
    expect(room2.phase).toBe("reveal");
    const row = answerRow(j1.participantId);
    expect(row.points).toBeGreaterThan(0); // optionIndex 1 is correct
    expect(participantRow(j1.participantId).score).toBe(row.points);
    expect(roomParticipant(room2, j1.participantId).score).toBe(row.points);
    expect(scoreSetCalls(updateSpy)).toHaveLength(1);
    expect(fake.state.scoreAttributions).toHaveLength(2);
    expect(fake.state.scoreAttributions.find((a) => a.participantId === j2.participantId)?.points).toBe(0);
    expect(resultsEmits(io)).toHaveLength(1);

    // A repeated reveal (e.g. host client retrying after the restart) is an
    // invalid transition and must NOT attribute points a second time.
    expect(await applyIntent(io, room2, "reveal")).toBe(false);
    expect(scoreSetCalls(updateSpy)).toHaveLength(1);
    expect(fake.state.scoreAttributions).toHaveLength(2);
    expect(resultsEmits(io)).toHaveLength(1);
    expect(participantRow(j1.participantId).score).toBe(row.points);
  });
});

describe("restart after reveal (phase reveal)", () => {
  it("preserves scores and answers, refuses a second reveal, and advancing does not re-score", async () => {
    const io = fakeIo();
    seedSession();
    const room = await loadRoom();
    const j1 = await joinPlayer(io, "s1", "Alice");
    const j2 = await joinPlayer(io, "s2", "Bob");
    await applyIntent(io, room, "start");
    const cb1 = vi.fn();
    await handleAnswer(io, j1.socket, answerInput(room, "slide1", 1), cb1); // correct
    const cb2 = vi.fn();
    await handleAnswer(io, j2.socket, answerInput(room, "slide1", 0), cb2); // wrong
    await applyIntent(io, room, "lock");
    expect(await applyIntent(io, room, "reveal")).toBe(true);
    const scoreP1 = participantRow(j1.participantId).score;
    expect(scoreP1).toBeGreaterThan(0);
    expect(participantRow(j2.participantId).score).toBe(0);

    const room2 = await simulateRestart();
    // Only emissions AFTER the restart count from here on.
    io.emit.mockClear();
    const updateSpy = vi.spyOn(fake.prisma.participant, "update");

    // Scores and answers come back from Postgres, phase stays "reveal".
    expect(room2.phase).toBe("reveal");
    expect(roomParticipant(room2, j1.participantId).score).toBe(scoreP1);
    expect(roomParticipant(room2, j2.participantId).score).toBe(0);
    expect(room2.answers.get("slide1")?.size).toBe(2);
    expect(sessionRow().phase).toBe("reveal");

    // Reveal is not applicable in phase reveal: no double attribution.
    expect(await applyIntent(io, room2, "reveal")).toBe(false);
    expect(resultsEmits(io)).toHaveLength(0); // nothing re-broadcast after restart
    expect(scoreSetCalls(updateSpy)).toHaveLength(0);

    // Advancing past the revealed slide goes straight to the next slide
    // WITHOUT re-emitting results for the revealed one.
    expect(await applyIntent(io, room2, "next")).toBe(true);
    expect(room2.phase).toBe("show");
    expect(room2.slideIndex).toBe(1);
    expect(room2.phaseEndsAt).not.toBeNull(); // next slide's timer armed
    expect(resultsEmits(io)).toHaveLength(0);
    expect(scoreSetCalls(updateSpy)).toHaveLength(0);
    expect(participantRow(j1.participantId).score).toBe(scoreP1);
    expect(sessionRow().currentSlideIndex).toBe(1);
  });
});

describe("recoverable score timing", () => {
  it("keeps an answer at five seconds worth 875 after a restart at twelve seconds", async () => {
    const shownAt = 1_800_000_000_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(shownAt);
    seedSession();
    const slide = sessionRow().slides[0];
    if (!slide) throw new Error("Missing quiz fixture");
    slide.timerSeconds = 20;
    const io = fakeIo();
    const room = await loadRoom();
    const j1 = await joinPlayer(io, "s1", "Alice");
    const j2 = await joinPlayer(io, "s2", "Bob");
    expect(await applyIntent(io, room, "start")).toBe(true);
    expect(room.slideShownAt).toBe(shownAt);

    now.mockReturnValue(shownAt + 5_000);
    const cb = vi.fn();
    await handleAnswer(io, j1.socket, answerInput(room, "slide1", 1), cb);
    expect(ackOf(cb)?.ok).toBe(true);
    expect(room.phase).toBe("show");

    now.mockReturnValue(shownAt + 12_000);
    const room2 = await simulateRestart();
    expect(room2.slideShownAt).toBe(shownAt);
    expect(room2.phase).toBe("show");
    expect(await applyIntent(io, room2, "lock")).toBe(true);
    expect(await applyIntent(io, room2, "reveal")).toBe(true);

    expect(answerRow(j1.participantId).points).toBe(875);
    expect(participantRow(j1.participantId).score).toBe(875);
    expect(fake.state.scoreAttributions.find((a) => a.participantId === j2.participantId)?.points).toBe(0);
    now.mockRestore();
  });

  it("blocks an old locked row whose score origin cannot be reconstructed", async () => {
    seedSession();
    const room = await loadRoom();
    room.phase = "locked";
    room.slideShownAt = null;
    sessionRow().phase = "locked";
    sessionRow().phaseEndsAt = null;
    sessionRow().slideShownAt = null;
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});

    const room2 = await simulateRestart();

    expect(room2.slideShownAt).toBeNull();
    expect(warning).toHaveBeenCalledWith(
      "[realtime] scoring time origin is uncertain for session sess1",
    );
    expect(await applyIntent(fakeIo(), room2, "reveal")).toBe(false);
    expect(fake.state.scoreAttributions).toHaveLength(0);
  });
});
