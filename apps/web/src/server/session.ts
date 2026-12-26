import { cookies } from "next/headers";
import { prisma } from "./db";
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  signSessionToken,
  verifySessionToken,
} from "./session-token";

export function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret === "change-me") {
    throw new Error("SESSION_SECRET must be set to a random value (see .env.example)");
  }
  return secret;
}

export async function setSessionCookie(userId: string, authVersion: number = 0): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, signSessionToken(userId, getSessionSecret(), Date.now(), authVersion), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
}

export async function getSessionUser() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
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
    select: { id: true, email: true, displayName: true, createdAt: true, authVersion: true },
  });
  if (!user || user.authVersion !== session.authVersion) return null;
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    createdAt: user.createdAt,
  };
}
