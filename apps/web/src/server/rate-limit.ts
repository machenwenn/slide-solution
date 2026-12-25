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

/**
 * Client IP from request headers: nginx overwrites X-Forwarded-For with
 * $remote_addr (deploy/nginx), so the header holds the address our proxy saw.
 * Take the LAST entry anyway: in a proxy chain the rightmost value is the one
 * added by the proxy closest to us, while client-supplied leading entries
 * are spoofable.
 */
export function clientIpFromHeaders(headers: {
  get(name: string): string | null;
}): string {
  const xff = headers.get("x-forwarded-for");
  const parts = xff?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  if (parts.length > 0) return parts[parts.length - 1] ?? "unknown";
  return "unknown";
}

// Predefined budgets (per window). Tuned for MVP: see docs/architecture.md §8.
// Join is limited PER PIN (not per IP): at live events everyone shares the
// venue Wi-Fi NAT, so an IP-based join limit would throttle legitimate mass
// joins; a per-PIN budget still caps flooding of one room, and a global budget
// blunts distributed PIN enumeration.
export const RATE_LIMITS = {
  join: { limit: 300, windowMs: 60_000 }, // per PIN (blockbuster events: hundreds join at once)
  joinGlobal: { limit: 2_000, windowMs: 60_000 }, // across all PINs (anti-enumeration)
  rejoin: { limit: 60, windowMs: 60_000 }, // per IP (NAT-tolerant; rejoin is per device token)
  rejoinToken: { limit: 20, windowMs: 60_000 }, // per token hash (bearer-token abuse, independent of IP)
  answer: { limit: 30, windowMs: 60_000 }, // per participant + session
  react: { limit: 20, windowMs: 10_000 }, // per participant + session (reactions can be spammy)
  hostHello: { limit: Number(process.env.HOST_HELLO_RATE_LIMIT_MAX ?? 30), windowMs: 60_000 }, // per IP
  viewerHello: { limit: 60, windowMs: 60_000 }, // per IP (anti PIN-enumeration oracle)
  // AUTH_RATE_LIMIT_MAX exists for the E2E suite only (all its calls come from
  // 127.0.0.1 and would exhaust the production budget); default stays 10.
  auth: { limit: Number(process.env.AUTH_RATE_LIMIT_MAX ?? 10), windowMs: 60_000 }, // per IP (login/register)
} as const;

/** Hard cap on participants per session; join is rejected with "session_full". */
export const MAX_PARTICIPANTS_PER_SESSION = 1_000;
