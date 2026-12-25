import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({
  prisma: {
    gameSession: { findFirst: vi.fn() },
    sessionSlide: { findMany: vi.fn(), findUnique: vi.fn() },
  },
}));

import { prisma } from "../db";
import { sessionsRouter } from "./sessions";

const pm = prisma as unknown as {
  gameSession: { findFirst: ReturnType<typeof vi.fn> };
  sessionSlide: {
    findMany: ReturnType<typeof vi.fn>;
    findUnique: ReturnType<typeof vi.fn>;
  };
};

function session(id: string, hostId: string, deckTitle: string) {
  return {
    id,
    hostId,
    pin: "123456",
    deckId: null,
    deckTitle,
    status: "ended",
    phase: "ended",
    currentSlideIndex: 0,
    startedAt: null,
    endedAt: new Date("2026-01-01T00:10:00.000Z"),
    slides: [{
      id: `slide-${id}`,
      position: 0,
      type: "content",
      data: { type: "content", title: `Title ${id}`, body: "" },
      timerSeconds: null,
      imageId: null,
    }],
    participants: [{
      id: `participant-${id}`,
      displayName: "=2+2",
      score: -10,
      joinedAt: new Date("2026-01-01T00:00:00.000Z"),
      kickedAt: null,
      answers: [],
    }],
  };
}

const sessions = new Map([
  ["session-a", session("session-a", "host-1", "Frozen A")],
  ["session-b", session("session-b", "host-1", "Frozen B")],
]);

function callerFor(hostId: string) {
  return sessionsRouter.createCaller({
    user: {
      id: hostId,
      email: `${hostId}@example.com`,
      displayName: null,
      createdAt: new Date(0),
    },
    ip: "127.0.0.1",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  pm.gameSession.findFirst.mockImplementation(({ where }: { where: { id: string; hostId: string } }) => {
    const row = sessions.get(where.id);
    return Promise.resolve(row?.hostId === where.hostId ? row : null);
  });
  pm.sessionSlide.findMany.mockResolvedValue([]);
  pm.sessionSlide.findUnique.mockResolvedValue(null);
});

describe("sessionId-scoped historical reads", () => {
  it("exports two sessions with the same PIN from their own frozen data", async () => {
    const caller = callerFor("host-1");
    const first = await caller.exportCsv({ sessionId: "session-a" });
    const second = await caller.exportCsv({ sessionId: "session-b" });

    expect(first.sessionId).toBe("session-a");
    expect(second.sessionId).toBe("session-b");
    expect(first.csv).toContain("session,session_id,session-a");
    expect(first.csv).toContain("Frozen A");
    expect(first.csv).not.toContain("Frozen B");
    expect(second.csv).toContain("session,session_id,session-b");
    expect(second.csv).toContain("Frozen B");
    expect(second.csv).not.toContain("Frozen A");
    expect(first.csv).toContain("participants,'=2+2,-10,");
    expect(pm.gameSession.findFirst).toHaveBeenCalledWith({
      where: { id: "session-a", hostId: "host-1" },
      include: {
        slides: { orderBy: { position: "asc" } },
        participants: { include: { answers: true } },
      },
    });
  });

  it("refuses a third-party host without querying by PIN", async () => {
    await expect(callerFor("host-2").exportCsv({ sessionId: "session-a" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(pm.gameSession.findFirst).toHaveBeenCalledWith({
      where: { id: "session-a", hostId: "host-2" },
      include: {
        slides: { orderBy: { position: "asc" } },
        participants: { include: { answers: true } },
      },
    });
  });

  it("reads session details and notes by the exact session identity", async () => {
    const caller = callerFor("host-1");
    await expect(caller.getById({ sessionId: "session-a" })).resolves.toMatchObject({
      session: { id: "session-a" },
      deck: { id: null, title: "Frozen A" },
    });
    pm.sessionSlide.findUnique.mockResolvedValue({
      id: "slide-session-a",
      speakerNotes: "Private note",
    });
    await expect(caller.getSpeakerNote({
      sessionId: "session-a",
      slideId: "slide-session-a",
    })).resolves.toEqual({ slideId: "slide-session-a", speakerNotes: "Private note" });
    expect(pm.sessionSlide.findUnique).toHaveBeenCalledWith({
      where: {
        sessionId_id: { sessionId: "session-a", id: "slide-session-a" },
      },
      select: { id: true, speakerNotes: true },
    });
  });
});
