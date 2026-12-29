import { prisma } from "../../db";
import {
  navigationPersistenceData,
  recordSessionCommand,
} from "../engine/persistence-service";
import type { RoomRuntime } from "../store";
import { createQuizScorer } from "./quiz-scoring";
import type { AnswerRecord, ResultsContext } from "./types";

export interface ScoreValue {
  points: number;
  total: number;
}

export class ScoreConflictError extends Error {
  constructor() {
    super("SCORE_TRANSITION_CONFLICT");
    this.name = "ScoreConflictError";
  }
}

export class ScoreAttributionError extends Error {
  constructor(cause: unknown) {
    super("SCORE_ATTRIBUTION_FAILED", { cause });
    this.name = "ScoreAttributionError";
  }
}

function scoreMap(rows: Array<{ participantId: string; points: number; total: number }>) {
  return Object.fromEntries(
    rows.map((row) => [row.participantId, { points: row.points, total: row.total }]),
  );
}

export async function attributeQuizScores(
  ctx: ResultsContext,
  isCorrect: (answer: AnswerRecord) => boolean,
): Promise<Record<string, ScoreValue>> {
  const transition = ctx.scoreTransition;
  if (!transition) return {};
  const scoreAnswer = createQuizScorer(
    {
      slideShownAt: ctx.shownAt ?? ctx.room.slideShownAt,
      timerSeconds: ctx.slide.timerSeconds,
    },
    isCorrect,
  );
  const sessionId = ctx.room.sessionId;
  const slideId = ctx.slide.id;

  try {
    return await prisma.$transaction(async (tx) => {
    const sessions = await tx.$queryRaw<Array<{
      id: string;
      phase: string;
      currentSlideIndex: number | null;
      navigationRevision: number;
    }>>`
      SELECT "id", "phase", "currentSlideIndex", "navigationRevision"
      FROM "GameSession"
      WHERE "id" = ${sessionId}
      FOR UPDATE
    `;
    const session = sessions[0];
    if (!session) throw new ScoreConflictError();

    const currentSlide = session.currentSlideIndex === null ? null : await tx.sessionSlide.findFirst({
      where: { sessionId, position: session.currentSlideIndex },
      select: { id: true },
    });
    if (session.phase !== transition.fromPhase || currentSlide?.id !== transition.fromSlideId) {
      throw new ScoreConflictError();
    }
    if (
      transition.fromNavigationRevision !== undefined &&
      session.navigationRevision !== transition.fromNavigationRevision
    ) {
      throw new ScoreConflictError();
    }

    const existing = await tx.scoreAttribution.findMany({
      where: { sessionId, slideId },
      select: { participantId: true, points: true, total: true },
    });
    if (existing.length > 0) return scoreMap(existing);

    const participants = await tx.participant.findMany({
      where: { sessionId },
      include: { answers: { where: { slideId } } },
    });
    const scores = participants.map((participant) => {
      const answer = participant.answers[0];
      const record: AnswerRecord | null = answer ? {
        participantId: participant.id,
        payload: answer.payload,
        receivedAt: answer.receivedAt.getTime(),
      } : null;
      const points = record ? scoreAnswer(record) : 0;
      return {
        participant,
        answer,
        points,
        total: participant.score + points,
      };
    });

    await tx.scoreAttribution.createMany({
      data: scores.map(({ participant, points, total }) => ({
        sessionId,
        slideId,
        participantId: participant.id,
        points,
        total,
      })),
    });
    for (const { participant, answer, points, total } of scores) {
      if (answer && answer.points !== points) {
        await tx.answer.update({
          where: { id: answer.id },
          data: { points },
        });
      }
      if (participant.score !== total) {
        await tx.participant.update({
          where: { id: participant.id },
          data: { score: total },
        });
      }
    }
    await tx.gameSession.update({
      where: { id: sessionId },
      data: {
        status: transition.status,
        phase: transition.phase,
        currentSlideIndex: transition.slideIndex,
        phaseEndsAt: transition.phaseEndsAt === null ? null : new Date(transition.phaseEndsAt),
        slideShownAt: transition.slideShownAt === null ? null : new Date(transition.slideShownAt),
        startedAt: transition.startedAt === null ? null : new Date(transition.startedAt),
        ...navigationPersistenceData(ctx.room),
      },
    });
    if (transition.command) await recordSessionCommand(tx, ctx.room, transition.command);
    return scoreMap(scores.map(({ participant, points, total }) => ({
      participantId: participant.id,
      points,
      total,
    })));
    });
  } catch (error) {
    if (error instanceof ScoreConflictError) throw error;
    throw new ScoreAttributionError(error);
  }
}

export function applyScoreValues(room: RoomRuntime, scores: Record<string, ScoreValue>): void {
  for (const [participantId, score] of Object.entries(scores)) {
    const participant = room.participants.get(participantId);
    if (participant) participant.score = score.total;
  }
}

export async function reloadRoomScores(room: RoomRuntime): Promise<void> {
  const participants = await prisma.participant.findMany({
    where: { sessionId: room.sessionId },
    select: { id: true, score: true },
  });
  for (const participant of participants) {
    const cached = room.participants.get(participant.id);
    if (cached) cached.score = participant.score;
  }
}
