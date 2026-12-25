import type { Socket } from "socket.io";
import { prisma } from "../../db";
import { getRateLimiter, RATE_LIMITS } from "../../rate-limit";
import { getSessionSecret } from "../../session";
import { SESSION_COOKIE, verifySessionToken } from "../../session-token";

// Shared socket-handling helpers: socket.data typing, host authentication
// from the session cookie, client IP (as seen by our nginx) and the
// fixed-window rate limiter. Used by every controller/service module.

export interface SocketData {
  role?: "host" | "player" | "viewer";
  pin?: string;
  sessionId?: string;
  participantId?: string;
  userId?: string;
  authVersion?: number;
}

export function data(socket: Socket): SocketData {
  return socket.data as SocketData;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

export interface HostSocketIdentity {
  userId: string;
  authVersion: number;
}

export async function hostIdentityFromSocket(socket: Socket): Promise<HostSocketIdentity | null> {
  const token = parseCookies(socket.handshake.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;
  let session: { userId: string; authVersion: number } | null = null;
  try {
    session = verifySessionToken(token, getSessionSecret());
  } catch {
    return null;
  }
  if (!session) return null;
  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { id: true, authVersion: true },
  });
  if (!user || user.authVersion !== session.authVersion) return null;
  return { userId: user.id, authVersion: user.authVersion };
}

export function socketIp(socket: Socket): string {
  // deploy/nginx overwrites X-Forwarded-For with $remote_addr, so the header
  // holds exactly the address our proxy saw. Still, take the LAST entry: in
  // a proxy chain the rightmost value is the one added by the proxy closest
  // to us, while client-supplied leading entries are spoofable.
  const xff = socket.handshake.headers["x-forwarded-for"];
  const raw = Array.isArray(xff) ? xff[0] : xff;
  const parts = raw?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  if (parts.length > 0) return parts[parts.length - 1] ?? "unknown";
  return socket.handshake.address ?? "unknown";
}

/** Fixed-window rate limit; returns true when the hit is allowed. */
export async function allow(scope: keyof typeof RATE_LIMITS, key: string): Promise<boolean> {
  const limiter = await getRateLimiter();
  const budget = RATE_LIMITS[scope];
  const rl = await limiter.check(scope, key, budget.limit, budget.windowMs);
  return rl.allowed;
}

export type Ack<T> = (response: T) => void;
