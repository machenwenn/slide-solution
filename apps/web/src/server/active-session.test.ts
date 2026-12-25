import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({
  prisma: { gameSession: { findFirst: vi.fn() } },
}));

import { prisma } from "./db";
import { findSessionPageView } from "./active-session";

const pm = prisma as unknown as {
  gameSession: { findFirst: ReturnType<typeof vi.fn> };
};

const openSession = {
  id: "session-b",
  hostId: "host-b",
  pin: "123456",
  status: "running",
  endedAt: null,
};

const endedSession = {
  id: "session-a",
  hostId: "host-a",
  pin: "123456",
  status: "ended",
  endedAt: new Date(),
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("findSessionPageView", () => {
  it("prefers the open session when a PIN has been reused", async () => {
    pm.gameSession.findFirst.mockResolvedValue(openSession);

    await expect(findSessionPageView("123456")).resolves.toEqual({
      id: "session-b",
      pin: "123456",
      status: "running",
      endedAt: null,
    });
    expect(pm.gameSession.findFirst).toHaveBeenCalledTimes(1);
    expect(pm.gameSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { pin: "123456", status: { not: "ended" } },
      }),
    );
  });

  it("uses the ended grace fallback only when no open session exists", async () => {
    pm.gameSession.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(endedSession);

    await expect(findSessionPageView("123456")).resolves.toMatchObject({ id: "session-a" });
    expect(pm.gameSession.findFirst).toHaveBeenCalledTimes(2);
  });

  it("does not fall back to another host's ended session", async () => {
    pm.gameSession.findFirst.mockResolvedValue(openSession);

    await expect(findSessionPageView("123456", "host-a")).resolves.toBeNull();
    expect(pm.gameSession.findFirst).toHaveBeenCalledTimes(1);
  });
});
