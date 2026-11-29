import { createHmac, timingSafeEqual } from "crypto";

// Pure session-token helpers (no Next.js imports) so they stay unit-testable.
// The token is an HMAC-SHA256-signed payload: base64url(json).base64url(sig).

export const SESSION_COOKIE = "slide_solution_session";
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days

export function signSessionToken(
  userId: string,
  secret: string,
  now: number = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, exp: now + SESSION_TTL_MS }),
  ).toString("base64url");
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionToken(
  token: string,
  secret: string,
  now: number = Date.now(),
): { userId: string } | null {
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac("sha256", secret).update(payload).digest();
  const actual = Buffer.from(sig, "base64url");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { sub?: unknown; exp?: unknown };
    if (typeof parsed.sub !== "string" || typeof parsed.exp !== "number") {
      return null;
    }
    if (parsed.exp < now) return null;
    return { userId: parsed.sub };
  } catch {
    return null;
  }
}
