import type { Participant } from "@prisma/client";
import { prisma } from "../db";
import { MAX_PARTICIPANTS_PER_SESSION } from "../rate-limit";

export type ParticipantAdmission =
  | { ok: true; participant: Participant }
  | { ok: false; reason: "session_not_found" | "session_full" };

export async function admitParticipant(
  sessionId: string,
  displayName: string,
  reconnectToken: string,
  limit = MAX_PARTICIPANTS_PER_SESSION,
): Promise<ParticipantAdmission> {
  return prisma.$transaction(async (tx) => {
    const sessions = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id", "status"
      FROM "GameSession"
      WHERE "id" = ${sessionId}
      FOR UPDATE
    `;
    const session = sessions[0];
    if (!session || session.status === "ended") {
      return { ok: false, reason: "session_not_found" };
    }
    const count = await tx.participant.count({ where: { sessionId } });
    if (count >= limit) {
      return { ok: false, reason: "session_full" };
    }
    const participant = await tx.participant.create({
      data: { sessionId, displayName, reconnectToken },
    });
    return { ok: true, participant };
  });
}
