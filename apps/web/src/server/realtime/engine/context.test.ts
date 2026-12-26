import type { Socket } from "socket.io";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  secret: "socket-session-test-secret",
}));

vi.mock("../../db", () => ({
  prisma: { user: { findUnique: mocks.findUnique } },
}));

vi.mock("../../session", () => ({
  getSessionSecret: () => mocks.secret,
}));

import { SESSION_COOKIE, signSessionToken } from "../../session-token";
import { hostIdentityFromSocket } from "./context";

function socketWithToken(token: string): Socket {
  return {
    handshake: { headers: { cookie: `${SESSION_COOKIE}=${token}` } },
  } as unknown as Socket;
}

beforeEach(() => {
  mocks.findUnique.mockReset();
});

describe("host socket authentication", () => {
  it("rejects a socket cookie from an earlier authentication version", async () => {
    mocks.findUnique.mockResolvedValue({ id: "user1", authVersion: 1 });
    const socket = socketWithToken(signSessionToken("user1", mocks.secret, Date.now(), 0));

    await expect(hostIdentityFromSocket(socket)).resolves.toBeNull();
  });

  it("returns the current host identity and version", async () => {
    mocks.findUnique.mockResolvedValue({ id: "user1", authVersion: 2 });
    const socket = socketWithToken(signSessionToken("user1", mocks.secret, Date.now(), 2));

    await expect(hostIdentityFromSocket(socket)).resolves.toEqual({ userId: "user1", authVersion: 2 });
  });
});
