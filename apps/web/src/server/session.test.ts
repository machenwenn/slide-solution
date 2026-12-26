import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  token: null as string | null,
  findUnique: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({
    get: () => mocks.token ? { value: mocks.token } : undefined,
  }),
}));

vi.mock("./db", () => ({
  prisma: { user: { findUnique: mocks.findUnique } },
}));

import { getSessionUser } from "./session";
import { signSessionToken } from "./session-token";

const SECRET = "session-test-secret";
const previousSecret = process.env.SESSION_SECRET;

beforeEach(() => {
  process.env.SESSION_SECRET = SECRET;
  mocks.token = null;
  mocks.findUnique.mockReset();
});

afterAll(() => {
  if (previousSecret === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = previousSecret;
});

describe("host session authentication version", () => {
  it("rejects a cookie issued before the password change", async () => {
    mocks.token = signSessionToken("user1", SECRET, Date.now(), 0);
    mocks.findUnique.mockResolvedValue({
      id: "user1",
      email: "host@example.test",
      displayName: null,
      createdAt: new Date(),
      authVersion: 1,
    });

    await expect(getSessionUser()).resolves.toBeNull();
  });

  it("accepts the current version without exposing it in the user context", async () => {
    const createdAt = new Date();
    mocks.token = signSessionToken("user1", SECRET, Date.now(), 1);
    mocks.findUnique.mockResolvedValue({
      id: "user1",
      email: "host@example.test",
      displayName: null,
      createdAt,
      authVersion: 1,
    });

    await expect(getSessionUser()).resolves.toEqual({
      id: "user1",
      email: "host@example.test",
      displayName: null,
      createdAt,
    });
  });
});
