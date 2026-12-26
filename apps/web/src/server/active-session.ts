import { isEndedSessionViewable, type SessionStatus } from "@slide-solution/shared";

import { prisma } from "./db";
import { endedSessionGraceMs } from "./ended-grace";

const pageViewSelect = {
  id: true,
  hostId: true,
  pin: true,
  status: true,
  endedAt: true,
} as const;

interface SessionPageRow {
  id: string;
  hostId: string;
  pin: string;
  status: SessionStatus;
  endedAt: Date | null;
}

function toPageView(session: SessionPageRow | null, requiredHostId?: string) {
  if (!session || (requiredHostId !== undefined && session.hostId !== requiredHostId)) {
    return null;
  }
  if (
    session.status === "ended" &&
    !isEndedSessionViewable(session.endedAt?.getTime() ?? null, Date.now(), endedSessionGraceMs())
  ) {
    return null;
  }
  const { id, pin, status, endedAt } = session;
  return { id, pin, status, endedAt };
}

export async function findSessionPageView(pin: string, requiredHostId?: string) {
  if (!/^\d{6}$/.test(pin)) return null;
  const openSession = await prisma.gameSession.findFirst({
    where: { pin, status: { not: "ended" } },
    orderBy: { createdAt: "desc" },
    select: pageViewSelect,
  });
  const session = openSession ?? await prisma.gameSession.findFirst({
    where: { pin, status: "ended" },
    orderBy: { endedAt: "desc" },
    select: pageViewSelect,
  });
  return toPageView(session, requiredHostId);
}

export async function findSessionPageViewById(sessionId: string, requiredHostId?: string) {
  if (sessionId.length === 0 || sessionId.length > 128) return null;
  const session = await prisma.gameSession.findFirst({
    where: { id: sessionId },
    select: pageViewSelect,
  });
  return toPageView(session, requiredHostId);
}

export function findOwnedSessionPageView(pin: string, userId: string) {
  return findSessionPageView(pin, userId);
}

export function findOwnedSessionPageViewById(sessionId: string, userId: string) {
  return findSessionPageViewById(sessionId, userId);
}
