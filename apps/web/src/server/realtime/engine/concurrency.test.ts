import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Server, Socket } from "socket.io";

// Mock the Prisma client: the engine modules import "../../db" from this
// directory's parent, which resolves to the same module the mock replaces.
vi.mock("../../db", () => ({
  prisma: {
    gameSession: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
    },
    participant: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      delete: vi.fn().mockResolvedValue({}),
    },
    answer: {
      create: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
    },
    reaction: {
      create: vi.fn().mockResolvedValue({}),
    },
    user: { findUnique: vi.fn() },
    sessionCommand: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    },
    $transaction: vi.fn(function (this: unknown, callback: (tx: unknown) => unknown) {
      return Promise.resolve(callback(this));
    }),
  },
}));

import { prisma } from "../../db";

// Typed view of the mocked prisma client (plain function properties, so
// referencing a spy does not trip @typescript-eslint/unbound-method).
const pm = prisma as unknown as {
  gameSession: { findUnique: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
  participant: {
    findUnique: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
  };
  answer: { create: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
  reaction: { create: ReturnType<typeof vi.fn> };
};
import { emptyReactionCounts, SOCKET_EVENTS, SPINNER_EXCLUDED_KEY, type SpinResultPayload } from "@slide-solution/shared";
import { createRoomFromSession, enqueue, removeRoom, type RoomParticipant, type RoomRuntime } from "../store";
import { applyIntent, scheduleAnswerWrite } from "./session-engine";
import { handleAnswer, handleReact } from "./answer-service";
import { handleHostAction, handleHostNavigation } from "./host-controller";
import { handleDisconnect, handlePlayerRejoin } from "./player-controller";

const PIN = "123456";
const PICK_ANSWER_DATA = {
  type: "pickanswer",
  title: "Q",
  question: "2+2?",
  options: ["3", "4"],
  correctIndex: 1,
};

function fakeIo(): Server & { emitMock: ReturnType<typeof vi.fn> } {
  const emit = vi.fn();
  const roomEmitter = { emit, except: () => ({ emit }) };
  return {
    to: () => roomEmitter,
    sockets: { sockets: new Map() },
    emitMock: emit,
  } as unknown as Server & { emitMock: ReturnType<typeof vi.fn> };
}

function fakeSocket(id: string): {
  socket: Socket;
  join: ReturnType<typeof vi.fn>;
  leave: ReturnType<typeof vi.fn>;
} {
  const join = vi.fn().mockResolvedValue(undefined);
  const leave = vi.fn().mockResolvedValue(undefined);
  const socket = {
    id,
    data: {},
    handshake: { headers: {}, address: "127.0.0.1" },
    join,
    leave,
  } as unknown as Socket;
  return { socket, join, leave };
}

type Ack = { ok: boolean; reason?: string; reconnectToken?: string };
const ackOf = (cb: ReturnType<typeof vi.fn>): Ack | undefined =>
  cb.mock.calls[0]?.[0] as Ack | undefined;

async function makeRoom(): Promise<RoomRuntime> {
  pm.gameSession.findUnique.mockResolvedValue({
    id: "sess1",
    pin: PIN,
    deckId: "deck1",
    status: "live",
    phase: "show",
    currentSlideIndex: 0,
    phaseEndsAt: null,
    slideShownAt: new Date(),
    startedAt: new Date(),
    endedAt: null,
    startSlideId: null,
    navigationRevision: 0,
    navigationMode: "live",
    slideProgress: {},
    hostId: "user1",
    deckTitle: "Original deck",
    slides: [
      { id: "slide1", position: 0, type: "pickanswer", timerSeconds: 30, data: PICK_ANSWER_DATA, imageUrl: null },
    ],
  });
  const room = await createRoomFromSession("sess1");
  room.phase = "show";
  room.slideIndex = 0;
  room.slideShownAt = Date.now();
  room.reactions = emptyReactionCounts();
  return room;
}

function addRoomParticipant(
  room: RoomRuntime,
  id: string,
  socketId: string,
  token = "tok-current",
): RoomParticipant {
  const p: RoomParticipant = {
    id,
    displayName: id === "p1" ? "Alice" : id,
    score: 0,
    reconnectToken: token,
    socketIds: new Set([socketId]),
    lastReactAt: 0,
    kickedAt: null,
  };
  room.participants.set(p.id, p);
  return p;
}

function addParticipant(room: RoomRuntime, socketId: string, token = "tok-current"): RoomParticipant {
  return addRoomParticipant(room, "p1", socketId, token);
}

function useSpinner(room: RoomRuntime): void {
  const slide = room.slides[0];
  if (!slide) throw new Error("Missing slide fixture");
  slide.type = "spinner";
  slide.data = { type: "spinner", title: "Wheel" };
  room.status = "running";
  room.slideState = {};
}

function playerSocket(room: RoomRuntime, id: string) {
  const { socket } = fakeSocket(id);
  socket.data = { role: "player", pin: room.pin, sessionId: room.sessionId, participantId: "p1" };
  return socket;
}

function hostSocket(room: RoomRuntime, id = "host1") {
  const { socket } = fakeSocket(id);
  socket.data = { role: "host", pin: room.pin, sessionId: room.sessionId, userId: room.ownerId, authVersion: 0 };
  room.hostSocketIds.add(id);
  return socket;
}

const answerPayload = { slideId: "slide1", navigationRevision: 0, payload: { optionIndex: 1 } };

let actionSequence = 0;
function actionPayload(action: string) {
  actionSequence += 1;
  return {
    action,
    commandId: `command-${action}-${actionSequence}`,
    navigationRevision: 0,
  };
}

beforeEach(() => {
  removeRoom("sess1");
  actionSequence = 0;
  vi.clearAllMocks();
  pm.participant.update.mockResolvedValue({});
  pm.participant.updateMany.mockResolvedValue({ count: 1 });
});

describe("serialized authorization (per-session queue)", () => {
  it("host lock enqueued before player answer rejects the stale revision", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    addParticipant(room, "s1");
    const s = playerSocket(room, "s1");

    const lockP = applyIntent(io, room, "lock");
    const cb = vi.fn();
    const ansP = handleAnswer(io, s, answerPayload, cb);
    await Promise.all([lockP, ansP]);

    expect(await lockP).toBe(true);
    expect(ackOf(cb)).toEqual({ ok: false, reason: "stale_revision" });
    expect(pm.answer.create).not.toHaveBeenCalled();
    expect(room.answers.get("slide1")?.size ?? 0).toBe(0);
  });

  it("player:answer enqueued before host:lock is accepted", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    addParticipant(room, "s1");
    const s = playerSocket(room, "s1");

    const cb = vi.fn();
    const ansP = handleAnswer(io, s, answerPayload, cb);
    await ansP; // the answer's queue task runs to completion first
    // The answer auto-locked the slide (sole active participant answered), so a
    // further explicit lock is an invalid transition — expected.
    const lockOk = await applyIntent(io, room, "lock");

    expect(ackOf(cb)).toEqual({ ok: true });
    expect(lockOk).toBe(false);
    expect(room.phase).toBe("locked");
    expect(room.answers.get("slide1")?.has("p1")).toBe(true);
  });

  it("does not use a legacy kickedAt timestamp to block a connected answer", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    const participant = addParticipant(room, "s1");
    participant.kickedAt = 123;
    const cb = vi.fn();

    await handleAnswer(io, playerSocket(room, "s1"), answerPayload, cb);

    expect(ackOf(cb)).toEqual({ ok: true });
    expect(pm.answer.create).toHaveBeenCalledTimes(1);
  });

  it("two simultaneous answers on a once slide: one ok, one duplicate", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    addParticipant(room, "s1");
    const s = playerSocket(room, "s1");

    const cb1 = vi.fn();
    const cb2 = vi.fn();
    await Promise.all([
      handleAnswer(io, s, answerPayload, cb1),
      handleAnswer(io, s, answerPayload, cb2),
    ]);

    const acks = [ackOf(cb1), ackOf(cb2)];
    expect(acks.filter((a) => a?.ok === true)).toHaveLength(1);
    expect(acks.filter((a) => a?.ok === false && a?.reason === "duplicate")).toHaveLength(1);
    expect(pm.answer.create).toHaveBeenCalledTimes(1);
  });
});

describe("serialized live actions and spinner draws", () => {
  it("draws from one connected roster snapshot minus current-slide exclusions", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    useSpinner(room);
    addParticipant(room, "s1");
    const connected = addRoomParticipant(room, "p2", "s2");
    connected.kickedAt = 123;
    const disconnected = addRoomParticipant(room, "p3", "s3");
    disconnected.socketIds.clear();
    room.slideState[SPINNER_EXCLUDED_KEY] = ["p1"];
    const cb = vi.fn();

    await handleHostAction(io, hostSocket(room), actionPayload("spin"), cb);

    const ack = ackOf(cb) as { ok: boolean; event?: { data: SpinResultPayload } };
    expect(ack.ok).toBe(true);
    expect(ack.event?.data.eligibleIds).toEqual(["p2"]);
    expect(ack.event?.data.winnerId).toBe("p2");
    expect(ack.event?.data.excludedIds).toEqual(["p1"]);
  });

  it("returns no_eligible when every connected participant is excluded", async () => {
    const room = await makeRoom();
    useSpinner(room);
    addParticipant(room, "s1");
    room.slideState[SPINNER_EXCLUDED_KEY] = ["p1"];
    const cb = vi.fn();

    await handleHostAction(fakeIo(), hostSocket(room), actionPayload("spin"), cb);

    expect(ackOf(cb)).toEqual({ ok: false, reason: "no_eligible" });
  });

  it("rejects slide actions during read-only review", async () => {
    const room = await makeRoom();
    useSpinner(room);
    room.navigationMode = "review";
    addParticipant(room, "s1");
    const cb = vi.fn();

    await handleHostAction(fakeIo(), hostSocket(room), actionPayload("spin"), cb);

    expect(ackOf(cb)).toEqual({ ok: false, reason: "read_only" });
  });

  it("drops an action whose slide changed while it waited in the queue", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    useSpinner(room);
    const first = room.slides[0];
    if (!first) throw new Error("Missing slide fixture");
    room.slides.push({ ...first, id: "slide2", position: 1 });
    addParticipant(room, "s1");
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    void enqueue(room, () => gate);

    const next = applyIntent(io, room, "next");
    const cb = vi.fn();
    const action = handleHostAction(io, hostSocket(room), actionPayload("spin"), cb);
    release();
    await Promise.all([next, action]);

    expect(room.slideIndex).toBe(1);
    expect(ackOf(cb)).toEqual({ ok: false, reason: "stale_revision" });
    expect(io.emitMock).not.toHaveBeenCalledWith(
      SOCKET_EVENTS.SLIDE_EVENT,
      expect.anything(),
    );
  });

  it("revalidates host membership after the action waited in the queue", async () => {
    const room = await makeRoom();
    useSpinner(room);
    addParticipant(room, "s1");
    const host = hostSocket(room);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    void enqueue(room, () => gate);

    const cb = vi.fn();
    const action = handleHostAction(fakeIo(), host, actionPayload("spin"), cb);
    room.hostSocketIds.delete(host.id);
    release();
    await action;

    expect(ackOf(cb)).toEqual({ ok: false, reason: "forbidden" });
  });
});

describe("rejoin validates the token BEFORE joining the room", () => {
  function mockRejoinLookup(token: string) {
    pm.participant.findUnique.mockResolvedValue({
      id: "p1",
      sessionId: "sess1",
      displayName: "Alice",
      score: 0,
      reconnectToken: token,
      kickedAt: null,
      session: { id: "sess1", pin: PIN, status: "live", endedAt: null },
    });
  }

  it("stale (rotated) token: rejected, socket never joins the room, no role", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    addParticipant(room, "s1", "tok-current");
    mockRejoinLookup("tok-current");
    pm.participant.updateMany.mockResolvedValueOnce({ count: 0 });
    const { socket: s2, join } = fakeSocket("s2");

    const cb = vi.fn();
    await handlePlayerRejoin(io, s2, { pin: PIN, reconnectToken: "tok-stale" }, cb);

    expect(ackOf(cb)).toEqual({ ok: false, reason: "session_not_found" });
    expect(join).not.toHaveBeenCalled();
    expect((s2.data as { role?: string }).role).toBeUndefined();
    expect(room.participants.get("p1")?.socketIds.has("s2")).toBe(false);
  });

  it("valid token: rotates, then joins the room and gets the player role", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    addParticipant(room, "s1", "tok-current");
    mockRejoinLookup("tok-current");
    const { socket: s2, join } = fakeSocket("s2");

    const cb = vi.fn();
    await handlePlayerRejoin(io, s2, { pin: PIN, reconnectToken: "tok-current" }, cb);

    const ack = ackOf(cb);
    expect(ack?.ok).toBe(true);
    expect(ack?.reconnectToken).toBeDefined();
    expect(ack?.reconnectToken).not.toBe("tok-current"); // rotated
    expect(join).toHaveBeenCalledWith("session:sess1");
    expect((s2.data as { role?: string }).role).toBe("player");
    expect(room.participants.get("p1")?.socketIds.has("s2")).toBe(true);
    expect(room.participants.get("p1")?.reconnectToken).toBe(ack?.reconnectToken);
  });

  it("rejects a PIN mismatch without changing the current membership", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    const participant = addParticipant(room, "s1", "tok-current");
    participant.socketIds.add("s2");
    mockRejoinLookup("tok-current");
    const { socket: s2, join, leave } = fakeSocket("s2");
    s2.data = { role: "player", pin: PIN, sessionId: room.sessionId, participantId: "p1" };

    const cb = vi.fn();
    await handlePlayerRejoin(io, s2, { pin: "654321", reconnectToken: "tok-current" }, cb);

    expect(ackOf(cb)).toEqual({ ok: false, reason: "session_not_found" });
    expect(pm.participant.updateMany).not.toHaveBeenCalled();
    expect(join).not.toHaveBeenCalled();
    expect(leave).not.toHaveBeenCalled();
    expect(participant.socketIds.has("s2")).toBe(true);
    expect(participant.reconnectToken).toBe("tok-current");
  });

  it("rejects an atomic rotation loser without attaching the socket", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    const participant = addParticipant(room, "s1", "tok-current");
    mockRejoinLookup("tok-current");
    pm.participant.updateMany.mockResolvedValueOnce({ count: 0 });
    const { socket: s2, join } = fakeSocket("s2");

    const cb = vi.fn();
    await handlePlayerRejoin(io, s2, { pin: PIN, reconnectToken: "tok-current" }, cb);

    expect(ackOf(cb)).toEqual({ ok: false, reason: "session_not_found" });
    expect(join).not.toHaveBeenCalled();
    expect(participant.socketIds.has("s2")).toBe(false);
    expect(participant.reconnectToken).toBe("tok-current");
  });

  it("allows only one successor when two rejoins rotate the same token", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    addParticipant(room, "s1", "tok-current");
    mockRejoinLookup("tok-current");
    let persistedToken = "tok-current";
    pm.participant.updateMany.mockImplementation(({
      where,
      data,
    }: {
      where: { reconnectToken: string };
      data: { reconnectToken: string };
    }) => {
      if (where.reconnectToken !== persistedToken) return Promise.resolve({ count: 0 });
      persistedToken = data.reconnectToken;
      return Promise.resolve({ count: 1 });
    });
    const first = fakeSocket("s2");
    const second = fakeSocket("s3");
    const firstCb = vi.fn();
    const secondCb = vi.fn();

    await Promise.all([
      handlePlayerRejoin(io, first.socket, { pin: PIN, reconnectToken: "tok-current" }, firstCb),
      handlePlayerRejoin(io, second.socket, { pin: PIN, reconnectToken: "tok-current" }, secondCb),
    ]);

    const acks = [ackOf(firstCb), ackOf(secondCb)];
    expect(acks.filter((ack) => ack?.ok)).toHaveLength(1);
    expect(acks.filter((ack) => !ack?.ok)).toHaveLength(1);
    expect(first.join.mock.calls.length + second.join.mock.calls.length).toBe(1);
  });

  it("restores spinner eligibility on rejoin before the next draw", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    useSpinner(room);
    const participant = addParticipant(room, "s1", "tok-current");
    participant.kickedAt = 123;
    addRoomParticipant(room, "p2", "s2");
    room.slideState[SPINNER_EXCLUDED_KEY] = [participant.id];
    const host = hostSocket(room);
    const firstDraw = vi.fn();
    await handleHostAction(io, host, actionPayload("spin"), firstDraw);
    expect((ackOf(firstDraw) as { event?: { data: SpinResultPayload } }).event?.data.eligibleIds).toEqual(["p2"]);

    participant.socketIds.clear();
    mockRejoinLookup("tok-current");
    const rejoined = fakeSocket("s3");
    const rejoinCb = vi.fn();
    await handlePlayerRejoin(io, rejoined.socket, { pin: PIN, reconnectToken: "tok-current" }, rejoinCb);
    expect(ackOf(rejoinCb)?.ok).toBe(true);
    expect(room.slideState[SPINNER_EXCLUDED_KEY]).toEqual([]);
    expect(participant.kickedAt).toBe(123);

    const secondDraw = vi.fn();
    await handleHostAction(io, host, actionPayload("spin"), secondDraw);
    const result = (ackOf(secondDraw) as { event?: { data: SpinResultPayload } }).event?.data;
    expect(result?.eligibleIds).toEqual(["p1", "p2"]);
  });

  it("does not restore eligibility on a refused rejoin or a tab close", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    useSpinner(room);
    const participant = addParticipant(room, "s1", "tok-current");
    room.slideState[SPINNER_EXCLUDED_KEY] = [participant.id];
    mockRejoinLookup("tok-current");
    pm.participant.updateMany.mockResolvedValueOnce({ count: 0 });
    const rejected = fakeSocket("s2");
    const rejectedCb = vi.fn();

    await handlePlayerRejoin(io, rejected.socket, { pin: PIN, reconnectToken: "tok-current" }, rejectedCb);
    expect(ackOf(rejectedCb)?.ok).toBe(false);
    expect(room.slideState[SPINNER_EXCLUDED_KEY]).toEqual(["p1"]);

    const current = playerSocket(room, "s1");
    handleDisconnect(io, current);
    await enqueue(room, () => Promise.resolve());
    expect(room.slideState[SPINNER_EXCLUDED_KEY]).toEqual(["p1"]);
  });

  it("restores eligibility on any accepted rejoin while another tab stays open", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    useSpinner(room);
    const participant = addParticipant(room, "s1", "tok-current");
    participant.socketIds.add("s2");
    room.slideState[SPINNER_EXCLUDED_KEY] = [participant.id];
    mockRejoinLookup("tok-current");
    const thirdTab = fakeSocket("s3");
    const cb = vi.fn();

    await handlePlayerRejoin(io, thirdTab.socket, { pin: PIN, reconnectToken: "tok-current" }, cb);

    expect(ackOf(cb)?.ok).toBe(true);
    expect(participant.socketIds).toEqual(new Set(["s1", "s2", "s3"]));
    expect(room.slideState[SPINNER_EXCLUDED_KEY]).toEqual([]);
  });
});

describe("host navigation guards", () => {
  it("reports an open quiz refusal separately from a stale revision", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    const { socket } = fakeSocket("host-navigation");
    socket.data = {
      role: "host",
      sessionId: room.sessionId,
      userId: room.ownerId,
      authVersion: 0,
    };
    room.hostSocketIds.add(socket.id);
    const cb = vi.fn();

    await handleHostNavigation(io, socket, {
      commandId: "blocked-next",
      navigationRevision: room.navigationRevision,
      target: { kind: "next" },
    }, cb);

    expect(ackOf(cb)).toEqual({ ok: false, reason: "invalid_transition" });
    expect(room.navigationRevision).toBe(0);
  });
});

describe("reaction persistence (Reaction rows for past-session totals)", () => {
  it("persists a connected reaction without using legacy kickedAt as a filter", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    const participant = addParticipant(room, "s1");
    participant.kickedAt = 123;
    const s = playerSocket(room, "s1");

    const cb = vi.fn();
    await handleReact(io, s, { type: "thumbsup" }, cb);

    expect(ackOf(cb)).toEqual({ ok: true });
    expect(room.reactions.thumbsup).toBe(1);
    expect(pm.reaction.create).toHaveBeenCalledTimes(1);
    expect(pm.reaction.create).toHaveBeenCalledWith({
      data: { sessionId: "sess1", participantId: "p1", type: "thumbsup" },
    });
  });

  it("reaction during the lobby is rejected and nothing is persisted", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    room.phase = "lobby";
    addParticipant(room, "s1");
    const s = playerSocket(room, "s1");

    const cb = vi.fn();
    await handleReact(io, s, { type: "heart" }, cb);

    expect(ackOf(cb)).toEqual({ ok: false, reason: "lobby" });
    expect(pm.reaction.create).not.toHaveBeenCalled();
    expect(room.reactions.heart).toBe(0);
  });

  it("anti-flood: a second reaction within 100ms is rejected and not persisted", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    addParticipant(room, "s1");
    const s = playerSocket(room, "s1");

    const cb1 = vi.fn();
    await handleReact(io, s, { type: "wow" }, cb1);
    const cb2 = vi.fn();
    await handleReact(io, s, { type: "wow" }, cb2);

    expect(ackOf(cb1)).toEqual({ ok: true });
    expect(ackOf(cb2)).toEqual({ ok: false, reason: "rate_limited" });
    expect(room.reactions.wow).toBe(1);
    expect(pm.reaction.create).toHaveBeenCalledTimes(1);
  });

  it("shares the anti-flood budget across all sockets of one participant", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    const participant = addParticipant(room, "s1");
    participant.socketIds.add("s2");
    const firstCb = vi.fn();
    const secondCb = vi.fn();

    await handleReact(io, playerSocket(room, "s1"), { type: "heart" }, firstCb);
    await handleReact(io, playerSocket(room, "s2"), { type: "heart" }, secondCb);

    expect(ackOf(firstCb)).toEqual({ ok: true });
    expect(ackOf(secondCb)).toEqual({ ok: false, reason: "rate_limited" });
    expect(pm.reaction.create).toHaveBeenCalledTimes(1);
  });

  it("does not count, broadcast or acknowledge a reaction whose write fails", async () => {
    const io = fakeIo();
    const room = await makeRoom();
    const participant = addParticipant(room, "s1");
    const socket = playerSocket(room, "s1");
    pm.reaction.create.mockRejectedValueOnce(new Error("write failed"));
    const cb = vi.fn();

    await handleReact(io, socket, { type: "thumbsup" }, cb);

    expect(ackOf(cb)).toEqual({ ok: false, reason: "persistence_failed" });
    expect(room.reactions.thumbsup).toBe(0);
    expect(participant.lastReactAt).toBe(0);
    expect(io.emitMock).not.toHaveBeenCalledWith(SOCKET_EVENTS.REACTION, expect.anything());

    const retryCb = vi.fn();
    await handleReact(io, socket, { type: "thumbsup" }, retryCb);
    expect(ackOf(retryCb)).toEqual({ ok: true });
    expect(room.reactions.thumbsup).toBe(1);
  });

  it("rejects a reaction after the session ended", async () => {
    const room = await makeRoom();
    room.status = "ended";
    room.phase = "ended";
    addParticipant(room, "s1");
    const cb = vi.fn();

    await handleReact(fakeIo(), playerSocket(room, "s1"), { type: "heart" }, cb);

    expect(ackOf(cb)).toEqual({ ok: false, reason: "session_ended" });
    expect(pm.reaction.create).not.toHaveBeenCalled();
    expect(room.reactions.heart).toBe(0);
  });
});

describe("answer persistence", () => {
  it("orders replacements without blocking another player and drains before lock", async () => {
    const room = await makeRoom();
    const io = fakeIo();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const events: string[] = [];
    const create = scheduleAnswerWrite(room, "p1", false, async () => {
      await gate;
      events.push("create");
    });
    const update = scheduleAnswerWrite(room, "p1", false, () => {
      events.push("update");
      return Promise.resolve();
    });
    const other = scheduleAnswerWrite(room, "p2", false, () => Promise.resolve());
    const lock = applyIntent(io, room, "lock");
    expect(await other).toBe(true);
    expect(events).toEqual([]);
    expect(room.phase).toBe("show");
    release();
    expect(await lock).toBe(true);
    expect(events).toEqual(["create", "update"]);
    expect(await Promise.all([create, update])).toEqual([true, true]);
  });

  it("does not cache a failed insert or reject a retry as duplicate", async () => {
    const room = await makeRoom();
    const io = fakeIo();
    addParticipant(room, "s1");
    const socket = playerSocket(room, "s1");
    const cb = vi.fn();
    pm.answer.create.mockRejectedValueOnce(new Error("write failed"));
    await handleAnswer(io, socket, answerPayload, cb);
    expect(ackOf(cb)?.ok).toBe(false);
    expect(room.answers.get("slide1")?.has("p1")).toBeFalsy();
    const retry = vi.fn();
    await handleAnswer(io, socket, answerPayload, retry);
    expect(ackOf(retry)).toEqual({ ok: true });
    expect(pm.answer.create).toHaveBeenCalledTimes(2);
  });

  it("does not update or lock another slide after a delayed heartbeat", async () => {
    const room = await makeRoom();
    addParticipant(room, "s1");
    pm.participant.update.mockImplementationOnce(() => {
      const first = room.slides[0];
      if (!first) throw new Error("Missing quiz fixture");
      room.slides.push({ ...first, id: "slide2" });
      room.slideIndex = 1;
      room.slideState = {};
      return Promise.resolve({});
    });
    const cb = vi.fn();
    await handleAnswer(fakeIo(), playerSocket(room, "s1"), answerPayload, cb);
    expect(ackOf(cb)).toEqual({ ok: true });
    expect(room.slideState).toEqual({});
    expect(room.phase).toBe("show");
  });
});
