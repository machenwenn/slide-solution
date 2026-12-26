import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({
  prisma: {
    gameSession: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    participant: { findMany: vi.fn().mockResolvedValue([]) },
    answer: { findMany: vi.fn().mockResolvedValue([]) },
  },
}));

import { prisma } from "../db";
import {
  createRoomFromSession,
  enqueue,
  getOrLoadOpenRoomByPin,
  getOrLoadViewableRoomByPin,
  getRoom,
  listRooms,
  removeRoom,
  roomName,
} from "./store";

const pm = prisma as unknown as {
  gameSession: {
    findUnique: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
  };
};

const sessions = {
  ended: {
    id: "session-a",
    pin: "123456",
    deckId: "deck-a",
    hostId: "host-a",
    status: "ended",
    phase: "ended",
    currentSlideIndex: null,
    phaseEndsAt: null,
    startedAt: null,
    endedAt: new Date(),
    slides: [],
  },
  open: {
    id: "session-b",
    pin: "123456",
    deckId: "deck-b",
    hostId: "host-b",
    status: "running",
    phase: "show",
    currentSlideIndex: null,
    phaseEndsAt: null,
    startedAt: new Date(),
    endedAt: null,
    slides: [],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  pm.gameSession.findUnique.mockImplementation(({ where }: { where: { id: string } }) =>
    Promise.resolve(sessions[where.id === "session-a" ? "ended" : "open"] ?? null),
  );
});

afterEach(() => {
  for (const room of listRooms()) removeRoom(room.sessionId);
});

describe("session-scoped rooms", () => {
  it("keeps ended and open sessions with the same PIN isolated", async () => {
    const ended = await createRoomFromSession("session-a");
    const open = await createRoomFromSession("session-b");

    expect(ended.pin).toBe(open.pin);
    expect(getRoom("session-a")).toBe(ended);
    expect(getRoom("session-b")).toBe(open);
    expect(roomName(ended.sessionId)).toBe("session:session-a");
    expect(roomName(open.sessionId)).toBe("session:session-b");

    removeRoom(ended.sessionId, ended);
    expect(getRoom("session-a")).toBeUndefined();
    expect(getRoom("session-b")).toBe(open);
  });

  it("does not let a late eviction remove a replacement room", async () => {
    const stale = await createRoomFromSession("session-a");
    removeRoom(stale.sessionId);
    const replacement = await createRoomFromSession("session-a");

    removeRoom(stale.sessionId, stale);

    expect(getRoom("session-a")).toBe(replacement);
  });

  it("resolves PIN entry explicitly to an open session", async () => {
    const open = await createRoomFromSession("session-b");
    pm.gameSession.findFirst.mockResolvedValue({ id: "session-b" });

    await expect(getOrLoadOpenRoomByPin("123456")).resolves.toBe(open);
    expect(pm.gameSession.findFirst).toHaveBeenCalledWith({
      where: { pin: "123456", status: { not: "ended" } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
  });

  it("prefers an open session over an ended session for viewers", async () => {
    const open = await createRoomFromSession("session-b");
    pm.gameSession.findFirst.mockResolvedValueOnce({ id: "session-b" });

    await expect(getOrLoadViewableRoomByPin("123456")).resolves.toBe(open);
    expect(pm.gameSession.findFirst).toHaveBeenCalledTimes(1);
  });

  it("loads the latest ended session for viewers only within the grace window", async () => {
    const ended = await createRoomFromSession("session-a");
    pm.gameSession.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "session-a", endedAt: sessions.ended.endedAt });

    await expect(getOrLoadViewableRoomByPin("123456")).resolves.toBe(ended);
    expect(pm.gameSession.findFirst).toHaveBeenNthCalledWith(2, {
      where: { pin: "123456", status: "ended" },
      orderBy: { endedAt: "desc" },
      select: { id: true, endedAt: true },
    });
  });

  it("rejects an ended session outside the grace window without loading it", async () => {
    pm.gameSession.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "session-a", endedAt: new Date(0) });

    await expect(getOrLoadViewableRoomByPin("123456")).resolves.toBeUndefined();
    expect(pm.gameSession.findUnique).not.toHaveBeenCalled();
  });
});

describe("per-session execution queue", () => {
  it("releases the queue after a task fails", async () => {
    const room = await createRoomFromSession("session-b");

    await expect(enqueue(room, () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await expect(enqueue(room, () => Promise.resolve("next"))).resolves.toBe("next");
  });

  it("does not block an independent session", async () => {
    const first = await createRoomFromSession("session-a");
    const second = await createRoomFromSession("session-b");
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    void enqueue(first, () => gate);

    await expect(enqueue(second, () => Promise.resolve("independent"))).resolves.toBe("independent");
    release();
  });
});
