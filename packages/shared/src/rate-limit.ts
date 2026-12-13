// Fixed-window rate limiting, pure core. The store is injected so the same
// limiter runs on an in-memory map (dev/tests/single VM) or on Redis
// (production, multi-instance) without changing call sites.

export interface WindowHit {
  count: number;
  resetAt: number;
}

export interface WindowStore {
  /** Increments the counter for key inside its current window, opening a new
   * window when none exists or the previous one expired. */
  hit(key: string, windowMs: number, now: number): Promise<WindowHit>;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

/** In-memory fixed-window store. Single-process only; used for dev and tests. */
export class MemoryWindowStore implements WindowStore {
  private entries = new Map<string, WindowHit>();

  constructor(private maxEntries = 100_000) {}

  hit(key: string, windowMs: number, now: number): Promise<WindowHit> {
    const existing = this.entries.get(key);
    if (!existing || now >= existing.resetAt) {
      const fresh: WindowHit = { count: 1, resetAt: now + windowMs };
      this.entries.set(key, fresh);
      if (this.entries.size > this.maxEntries) this.sweep(now);
      return Promise.resolve(fresh);
    }
    existing.count += 1;
    return Promise.resolve(existing);
  }

  /** Drops expired entries so the map cannot grow unbounded. */
  private sweep(now: number): void {
    for (const [k, v] of this.entries) {
      if (now >= v.resetAt) this.entries.delete(k);
    }
  }
}

export class RateLimiter {
  constructor(private store: WindowStore) {}

  /**
   * Fixed-window check: `limit` hits per `windowMs` per (scope, key).
   * Returns whether the hit is allowed plus remaining quota and window end.
   */
  async check(
    scope: string,
    key: string,
    limit: number,
    windowMs: number,
    now: number = Date.now(),
  ): Promise<RateLimitResult> {
    const { count, resetAt } = await this.store.hit(`${scope}:${key}`, windowMs, now);
    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      resetAt,
    };
  }
}
