import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  verify: vi.fn(),
  hash: vi.fn(),
  setSessionCookie: vi.fn(),
  clearSessionCookie: vi.fn(),
  getSessionUser: vi.fn(),
  revokeHostAuthentication: vi.fn(),
  checkRateLimit: vi.fn(),
}));

vi.mock("argon2", () => ({
  default: { verify: mocks.verify, hash: mocks.hash },
}));

vi.mock("../db", () => ({
  prisma: {
    user: {
      findUnique: mocks.findUnique,
      update: mocks.update,
      create: mocks.create,
    },
  },
}));

vi.mock("../session", () => ({
  setSessionCookie: mocks.setSessionCookie,
  clearSessionCookie: mocks.clearSessionCookie,
  getSessionUser: mocks.getSessionUser,
}));

vi.mock("../realtime/host-sessions", () => ({
  revokeHostAuthentication: mocks.revokeHostAuthentication,
}));

vi.mock("../rate-limit", () => ({
  getRateLimiter: () => Promise.resolve({ check: mocks.checkRateLimit }),
  RATE_LIMITS: { auth: { limit: 10, windowMs: 60_000 } },
  clientIpFromHeaders: () => "unknown",
}));

import { authRouter } from "./auth";

const input = {
  currentPassword: "old-password",
  newPassword: "new-password",
  confirmPassword: "new-password",
};

function caller() {
  return authRouter.createCaller({
    user: {
      id: "user1",
      email: "host@example.test",
      displayName: null,
      createdAt: new Date(),
    },
    ip: "127.0.0.1",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.checkRateLimit.mockResolvedValue({ allowed: true });
  mocks.verify.mockResolvedValue(true);
  mocks.hash.mockResolvedValue("new-hash");
  mocks.findUnique.mockResolvedValue({
    id: "user1",
    email: "host@example.test",
    passwordHash: "old-hash",
    authVersion: 0,
  });
  mocks.update.mockResolvedValue({ authVersion: 1 });
  mocks.setSessionCookie.mockResolvedValue(undefined);
});

describe("changePassword", () => {
  it("increments the auth version, revokes host sockets and rotates the current cookie", async () => {
    await expect(caller().changePassword(input)).resolves.toEqual({ ok: true });

    expect(mocks.verify).toHaveBeenCalledWith("old-hash", "old-password");
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: "user1" },
      data: { passwordHash: "new-hash", authVersion: { increment: 1 } },
      select: { authVersion: true },
    });
    expect(mocks.revokeHostAuthentication).toHaveBeenCalledWith("user1");
    expect(mocks.setSessionCookie).toHaveBeenCalledWith("user1", 1);
  });

  it("does not revoke or update anything when the current password is wrong", async () => {
    mocks.verify.mockResolvedValue(false);

    await expect(caller().changePassword(input)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.revokeHostAuthentication).not.toHaveBeenCalled();
    expect(mocks.setSessionCookie).not.toHaveBeenCalled();
  });
});
