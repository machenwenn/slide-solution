import { describe, expect, it } from "vitest";

import { MemoryWindowStore, RateLimiter } from "./rate-limit";

describe("RateLimiter with MemoryWindowStore (fixed window)", () => {
  it("allows up to `limit` hits, then blocks", async () => {
    const limiter = new RateLimiter(new MemoryWindowStore());
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i++) {
      const r = await limiter.check("join", "ip:1", 3, 60_000, t0 + i);
      expect(r.allowed).toBe(true);
      expect(r.remaining).toBe(3 - (i + 1));
    }
    const blocked = await limiter.check("join", "ip:1", 3, 60_000, t0 + 3);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.resetAt).toBe(t0 + 60_000);
  });

  it("resets the window after it expires", async () => {
    const limiter = new RateLimiter(new MemoryWindowStore());
    const t0 = 1_000_000;
    await limiter.check("join", "ip:1", 1, 60_000, t0);
    expect((await limiter.check("join", "ip:1", 1, 60_000, t0 + 1)).allowed).toBe(false);
    const after = await limiter.check("join", "ip:1", 1, 60_000, t0 + 60_000);
    expect(after.allowed).toBe(true);
    expect(after.resetAt).toBe(t0 + 120_000);
  });

  it("scopes and keys are independent", async () => {
    const limiter = new RateLimiter(new MemoryWindowStore());
    const t0 = 5_000;
    await limiter.check("join", "ip:1", 1, 60_000, t0);
    expect((await limiter.check("join", "ip:1", 1, 60_000, t0)).allowed).toBe(false);
    expect((await limiter.check("join", "ip:2", 1, 60_000, t0)).allowed).toBe(true);
    expect((await limiter.check("answer", "ip:1", 1, 60_000, t0)).allowed).toBe(true);
  });
});
