import { Redis } from "ioredis";
import { MemoryWindowStore, RateLimiter, type WindowHit, type WindowStore } from "@slide-solution/shared";

// Server rate limiter. Production uses Redis (shared counters across
// instances); when Redis is unreachable (local dev without Redis) it falls
// back to a per-process memory store so the app keeps working.

/** Fixed-window store backed by Redis INCR + PEXPIRE. */
class RedisWindowStore implements WindowStore {
  constructor(private redis: Redis) {}

  async hit(key: string, windowMs: number, now: number): Promise<WindowHit> {
    const fullKey = `rl:${key}`;
    const count = await this.redis.incr(fullKey);
    if (count === 1) {
      await this.redis.pexpire(fullKey, windowMs);
    }
    const ttl = await this.redis.pttl(fullKey);
    return { count, resetAt: now + (ttl > 0 ? ttl : windowMs) };
  }
}

function createRedisStore(url: string): WindowStore {
  const redis = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    retryStrategy: () => null, // do not retry forever; fallback to memory
  });
  redis.on("error", () => {
    /* handled by the reachability probe below */
  });
  return new RedisWindowStore(redis);
}

let limiter: RateLimiter | null = null;
let warned = false;

/** Singleton rate limiter: Redis when reachable, memory otherwise. */
export async function getRateLimiter(): Promise<RateLimiter> {
  if (limiter) return limiter;
  const url = process.env.REDIS_URL;
  if (url) {
    try {
      const store = createRedisStore(url);
      // Probe: force a connection with a short timeout.
      await Promise.race([
        store.hit("__probe__", 1000, Date.now()),
        new Promise((_, reject) => setTimeout(() => reject(new Error("redis probe timeout")), 1500)),
      ]);
      limiter = new RateLimiter(store);
      return limiter;
    } catch {
      if (!warned) {
        warned = true;
        console.warn("[rate-limit] Redis unreachable, using in-memory rate limiting (single process only)");
      }
    }
  }
  limiter = new RateLimiter(new MemoryWindowStore());
  return limiter;
}

/** Client IP from request/socket headers: nginx sets X-Forwarded-For. */
export function clientIpFromHeaders(headers: {
  get(name: string): string | null;
}): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]?.trim() ?? "unknown";
  return "unknown";
}

// Predefined budgets (per window). Tuned for MVP: see docs/architecture.md §8.
export const RATE_LIMITS = {
  join: { limit: 10, windowMs: 60_000 }, // per IP
  rejoin: { limit: 20, windowMs: 60_000 }, // per IP
  answer: { limit: 30, windowMs: 60_000 }, // per participant + session
  react: { limit: 20, windowMs: 10_000 }, // per participant + session (reactions can be spammy)
  hostHello: { limit: 30, windowMs: 60_000 }, // per IP
  auth: { limit: 10, windowMs: 60_000 }, // per IP (login/register)
} as const;
