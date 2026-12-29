import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Server } from "socket.io";

const fake = vi.hoisted(() => {
  interface SlideRow {
    id: string;
    position: number;
    type: string;
    timerSeconds: number | null;
    data: unknown;
    imageId: string | null;
  }
  interface SessionRow {
    id: string;
    pin: string;
    deckId: string;
    hostId: string;
    deckTitle: string;
    status: string;
    phase: string;
    currentSlideIndex: number | null;
    phaseEndsAt: Date | null;
    slideShownAt: Date | null;
    startedAt: Date | null;
    endedAt: Date | null;
    startSlideId: string | null;
    navigationRevision: number;
    navigationMode: string;
    slideProgress: Record<string, unknown>;
    slides: SlideRow[];
  }
  interface CommandRow {
    sessionId: string;
    commandId: string;
    payloadHash: string;
    navigationRevision: number;
  }
  const state: {
    session: SessionRow | null;
    commands: Map<string, CommandRow>;
    updates: number;
  } = {
    session: null,
    commands: new Map(),
    updates: 0,
  };
  const prisma = {
    gameSession: {
      findUnique: (args: { where: { id: string } }) => {
        const session = state.session;
        return Promise.resolve(session && session.id === args.where.id
          ? { ...session, slides: [...session.slides].sort((a, b) => a.position - b.position) }
          : null);
      },
      findMany: () => Promise.resolve(state.session ? [{ id: state.session.id }] : []),
      update: (args: { where: { id: string }; data: Record<string, unknown> }) => {
        if (state.session?.id === args.where.id) {
          Object.assign(state.session, args.data);
          state.updates += 1;
        }
        return Promise.resolve({});
      },
    },
    sessionCommand: {
      findUnique: (args: { where: { sessionId_commandId: { sessionId: string; commandId: string } } }) => {
        const key = args.where.sessionId_commandId;
        return Promise.resolve(state.commands.get(`${key.sessionId}:${key.commandId}`) ?? null);
      },
      create: (args: { data: CommandRow }) => {
        state.commands.set(`${args.data.sessionId}:${args.data.commandId}`, { ...args.data });
        return Promise.resolve(args.data);
      },
    },
    participant: { findMany: () => Promise.resolve([]) },
    answer: { findMany: () => Promise.resolve([]) },
    $transaction: vi.fn(function (this: unknown, callback: (tx: unknown) => unknown) {
      return Promise.resolve(callback(this));
    }),
  };
  return { state, prisma };
});

vi.mock("../../db", () => ({ prisma: fake.prisma }));

import { createRoomFromSession, listRooms, recoverRooms, removeRoom } from "../store";
import { canNavigate } from "./host-controller";
import { applyCommand } from "./session-engine";

function fakeIo(): Server {
  const emitter = { emit: vi.fn(), except: () => emitter };
  return { to: () => emitter } as unknown as Server;
}

function command(commandId: string, navigationRevision: number) {
  return { commandId, navigationRevision, payloadHash: `hash-${commandId}` };
}

function seedSession() {
  fake.state.session = {
    id: "session-navigation",
    pin: "123456",
    deckId: "deck-navigation",
    hostId: "host-navigation",
    deckTitle: "Navigation",
    status: "lobby",
    phase: "lobby",
    currentSlideIndex: null,
    phaseEndsAt: null,
    slideShownAt: null,
    startedAt: null,
    endedAt: null,
    startSlideId: "slide-a",
    navigationRevision: 0,
    navigationMode: "live",
    slideProgress: {},
    slides: ["slide-a", "slide-b", "slide-c"].map((id, position) => ({
      id,
      position,
      type: "content",
      timerSeconds: null,
      data: { type: "content", title: id, body: "" },
      imageId: null,
    })),
  };
}

beforeEach(() => {
  for (const room of listRooms()) removeRoom(room.sessionId);
  fake.state.commands.clear();
  fake.state.updates = 0;
  vi.clearAllMocks();
  seedSession();
});

describe("persisted navigation commands", () => {
  it("preserves an untimed frozen quiz when loading the room", async () => {
    const slide = fake.state.session?.slides[0];
    if (!slide) throw new Error("missing slide");
    slide.type = "pickanswer";
    slide.timerSeconds = null;
    slide.data = {
      type: "pickanswer",
      title: "Question",
      question: "2+2?",
      options: ["3", "4"],
      correctIndex: 1,
    };

    const room = await createRoomFromSession("session-navigation");

    expect(room.slides[0]?.timerSeconds).toBeNull();
  });

  it("starts at the target once and acknowledges an identical retry without another write", async () => {
    const room = await createRoomFromSession("session-navigation");
    room.startSlideId = "slide-b";
    const io = fakeIo();
    const first = await applyCommand(io, room, "start", command("start-current", 0));
    expect(first).toEqual({ ok: true });
    expect(room.slideIndex).toBe(1);
    expect(room.navigationRevision).toBe(1);
    expect(fake.state.updates).toBe(1);

    const retry = await applyCommand(io, room, "start", command("start-current", 0));
    expect(retry).toEqual({ ok: true, duplicate: true });
    expect(room.slideIndex).toBe(1);
    expect(room.navigationRevision).toBe(1);
    expect(fake.state.updates).toBe(1);
  });

  it("serializes identical and distinct concurrent commands by revision", async () => {
    const room = await createRoomFromSession("session-navigation");
    const io = fakeIo();
    const identical = await Promise.all([
      applyCommand(io, room, "start", command("shared-start", 0)),
      applyCommand(io, room, "start", command("shared-start", 0)),
    ]);
    expect(identical.filter((result) => result.duplicate)).toHaveLength(1);
    expect(fake.state.updates).toBe(1);

    const other = await createRoomFromSession("session-navigation");
    const distinct = await Promise.all([
      applyCommand(io, other, "next", command("next-one", 1)),
      applyCommand(io, other, "next", command("next-two", 1)),
    ]);
    expect(distinct.filter((result) => result.ok)).toHaveLength(1);
    expect(distinct.filter((result) => result.reason === "stale_revision")).toHaveLength(1);
    expect(other.navigationRevision).toBe(2);
  });

  it("persists review progress and rejects an old command after recovery", async () => {
    const room = await createRoomFromSession("session-navigation");
    const io = fakeIo();
    expect((await applyCommand(io, room, "start", command("start", 0))).ok).toBe(true);
    expect((await applyCommand(io, room, "next", command("next", 1))).ok).toBe(true);
    expect((await applyCommand(io, room, "previous", command("previous", 2))).ok).toBe(true);
    expect(room.navigationMode).toBe("review");
    expect(room.slideIndex).toBe(0);
    expect(room.navigationRevision).toBe(3);

    removeRoom(room.sessionId);
    await recoverRooms();
    const recovered = await createRoomFromSession("session-navigation");
    expect(recovered.navigationMode).toBe("review");
    expect(recovered.navigationRevision).toBe(3);
    expect(recovered.slideProgress["slide-a"]?.visitCount).toBe(2);

    const stale = await applyCommand(io, recovered, "next", command("old-next", 1));
    expect(stale).toEqual({ ok: false, reason: "stale_revision" });
    const retry = await applyCommand(io, recovered, "previous", command("previous", 2));
    expect(retry).toEqual({ ok: true, duplicate: true });
    expect(recovered.navigationRevision).toBe(3);
  });
});

describe("open quiz navigation guards", () => {
  it("allows next only for an unanswered untimed quiz and preserves locked exits", async () => {
    const room = await createRoomFromSession("session-navigation");
    const slide = room.slides[0];
    if (!slide) throw new Error("missing slide");
    slide.type = "pickanswer";
    slide.data = {
      type: "pickanswer",
      title: "Question",
      question: "2+2?",
      options: ["3", "4"],
      correctIndex: 1,
    };
    room.status = "running";
    room.phase = "show";
    room.slideIndex = 0;
    room.navigationMode = "live";
    slide.timerSeconds = 30;
    expect(canNavigate(room, "next")).toBe(false);
    expect(canNavigate(room, "previous")).toBe(false);
    expect(canNavigate(room, "goto")).toBe(false);

    slide.timerSeconds = null;
    room.slideState = { answeredCount: 0 };
    expect(canNavigate(room, "next")).toBe(true);
    expect(canNavigate(room, "previous")).toBe(false);
    expect(canNavigate(room, "goto")).toBe(false);
    room.slideState = { answeredCount: 1 };
    expect(canNavigate(room, "next")).toBe(false);

    room.phase = "locked";
    expect(canNavigate(room, "next")).toBe(true);
    expect(canNavigate(room, "previous")).toBe(true);
    expect(canNavigate(room, "goto")).toBe(true);
    room.phase = "show";
    room.navigationMode = "review";
    expect(canNavigate(room, "next")).toBe(true);
  });
});
