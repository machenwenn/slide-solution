import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  SESSION_TTL_MS,
  signSessionToken,
  verifySessionToken,
} from "./session-token";

const SECRET = "test-secret";
const NOW = 1_700_000_000_000;

describe("session token", () => {
  it("round-trips a signed token", () => {
    const token = signSessionToken("user_1", SECRET, NOW);
    expect(verifySessionToken(token, SECRET, NOW)).toEqual({ userId: "user_1", authVersion: 0 });
  });

  it("round-trips the host authentication version", () => {
    const token = signSessionToken("user_1", SECRET, NOW, 7);
    expect(verifySessionToken(token, SECRET, NOW)).toEqual({ userId: "user_1", authVersion: 7 });
  });

  it("treats a legacy token without a version as version zero", () => {
    const payload = Buffer.from(
      JSON.stringify({ sub: "user_1", exp: NOW + SESSION_TTL_MS }),
    ).toString("base64url");
    const sig = createHmac("sha256", SECRET).update(payload).digest("base64url");
    expect(verifySessionToken(`${payload}.${sig}`, SECRET, NOW)).toEqual({
      userId: "user_1",
      authVersion: 0,
    });
  });

  it("rejects a token signed with another secret", () => {
    const token = signSessionToken("user_1", "other-secret", NOW);
    expect(verifySessionToken(token, SECRET, NOW)).toBeNull();
  });

  it("rejects a tampered payload", () => {
    const token = signSessionToken("user_1", SECRET, NOW);
    const [payload, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ sub: "admin", exp: NOW + SESSION_TTL_MS })).toString("base64url");
    expect(verifySessionToken(`${forged}.${sig}`, SECRET, NOW)).toBeNull();
    expect(payload).toBeTruthy();
  });

  it("rejects an expired token", () => {
    const token = signSessionToken("user_1", SECRET, NOW);
    expect(verifySessionToken(token, SECRET, NOW + SESSION_TTL_MS + 1)).toBeNull();
  });

  it("rejects malformed tokens", () => {
    expect(verifySessionToken("", SECRET, NOW)).toBeNull();
    expect(verifySessionToken("no-dot", SECRET, NOW)).toBeNull();
    expect(verifySessionToken("!!!.???", SECRET, NOW)).toBeNull();
  });
});
