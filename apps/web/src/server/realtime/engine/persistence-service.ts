import type { Prisma } from "@prisma/client";
import type { NavigationCommand, SlideProgress } from "@slide-solution/shared";
import { prisma } from "../../db";
import type { RoomRuntime } from "../store";

export type SessionTransaction = Prisma.TransactionClient;

export function currentSlideProgress(room: RoomRuntime): SlideProgress | undefined {
  const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  return slide ? room.slideProgress[slide.id] : undefined;
}

export function syncCurrentSlideProgress(room: RoomRuntime): void {
  const slide = room.slideIndex === null ? null : room.slides[room.slideIndex] ?? null;
  if (!slide) return;
  const current = room.slideProgress[slide.id];
  if (!current) return;
  room.slideProgress = {
    ...room.slideProgress,
    [slide.id]: { ...current, slideState: room.slideState },
  };
}

export function updateSlideProgress(
  room: RoomRuntime,
  slideId: string,
  update: (progress: SlideProgress) => SlideProgress,
): void {
  const current = room.slideProgress[slideId] ?? {
    visitCount: 0,
    collectionStatus: "closed" as const,
    correctionVisible: false,
    resultsVisible: false,
    phase: "lobby" as const,
    slideState: {},
    slideEvent: null,
    results: null,
    shownAt: null,
  };
  room.slideProgress = {
    ...room.slideProgress,
    [slideId]: update(current),
  };
}

export function navigationPersistenceData(room: RoomRuntime) {
  syncCurrentSlideProgress(room);
  return {
    startSlideId: room.startSlideId,
    navigationRevision: room.navigationRevision,
    navigationMode: room.navigationMode,
    slideProgress: room.slideProgress as unknown as Prisma.InputJsonValue,
  };
}

export async function recordSessionCommand(
  tx: SessionTransaction,
  room: RoomRuntime,
  command: NavigationCommand,
): Promise<void> {
  await tx.sessionCommand.create({
    data: {
      sessionId: room.sessionId,
      commandId: command.commandId,
      payloadHash: command.payloadHash,
      navigationRevision: room.navigationRevision,
    },
  });
}

export async function persistRoomState(
  room: RoomRuntime,
  command?: NavigationCommand,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.gameSession.update({
      where: { id: room.sessionId },
      data: {
        status: room.status,
        phase: room.phase,
        currentSlideIndex: room.slideIndex,
        phaseEndsAt: room.phaseEndsAt ? new Date(room.phaseEndsAt) : null,
        slideShownAt: room.slideShownAt ? new Date(room.slideShownAt) : null,
        ...(room.startedAt ? { startedAt: new Date(room.startedAt) } : {}),
        ...(room.status === "ended" ? { endedAt: new Date() } : {}),
        ...navigationPersistenceData(room),
      },
    });
    if (command) await recordSessionCommand(tx, room, command);
  });
}

export async function persistRoomProgress(
  room: RoomRuntime,
  command?: NavigationCommand,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.gameSession.update({
      where: { id: room.sessionId },
      data: navigationPersistenceData(room),
    });
    if (command) await recordSessionCommand(tx, room, command);
  });
}

export async function findSessionCommand(room: RoomRuntime, commandId: string) {
  return prisma.sessionCommand.findUnique({
    where: { sessionId_commandId: { sessionId: room.sessionId, commandId } },
  });
}
