import { z } from "zod";
import {
  effectiveSlideTimer,
  emptyReactionCounts,
  hasSlideTimer,
  isEndedSessionViewable,
  parseSlideData,
  type ReactionCounts,
  type RoomSlideMeta,
  type RoomState,
  type SessionPhase,
  type SlideData,
  type SlideProgress,
} from "@slide-solution/shared";
import { prisma } from "../db";
import { endedSessionGraceMs } from "../ended-grace";

// In-memory room store. Live state is authoritative here while the process
// runs; every transition is mirrored to Postgres (GameSession.phase /
// currentSlideIndex) so a restart can rebuild rooms via recoverRooms().
// A Redis-backed store can replace this map later without engine changes.

export interface RuntimeSlide extends RoomSlideMeta {
  data: SlideData;
  imageId?: string | null;
  imageUrl: string | null;
}

export interface RoomParticipant {
  id: string;
  displayName: string;
  score: number;
  reconnectToken: string;
  /**
   * All currently connected sockets of this participant. A participant may be
   * online from several windows/devices at once (same session ID): it stays
   * "connected" until the LAST socket disconnects.
   */
  socketIds: Set<string>;
  /** Last accepted reaction timestamp (ms) — anti-flood throttle (0.5s min). */
  lastReactAt: number;
  /** Legacy moderation timestamp retained for historical exports only. */
  kickedAt: number | null;
}

export interface CachedAnswer {
  payload: unknown;
  receivedAt: number;
}

export interface RoomRuntime extends RoomState {
  /** Session host, independent of the current deck owner. */
  ownerId: string;
  slides: RuntimeSlide[];
  /** All connected host sockets (the host may have several windows open). */
  hostSocketIds: Set<string>;
  startedAt: number | null;
  participants: Map<string, RoomParticipant>;
  /** slideId -> participantId -> answer */
  answers: Map<string, Map<string, CachedAnswer>>;
  slideShownAt: number | null;
  timerHandle: ReturnType<typeof setTimeout> | null;
  /**
   * Per-slide transient state owned by the current slide type's handler
   * (e.g. spinner exclusions, highlighted answer). Reset on slide change;
   * broadcast to clients as SessionState.slideState / StateDiff.slideState.
   */
  slideState: Record<string, unknown>;
  /** Live reaction tallies (runtime-only, like answers); broadcast as SessionState.reactions. */
  reactions: ReactionCounts;
  /**
   * Per-session serialization queue: state transitions (applyIntent) and
   * answer writes are chained through it so concurrently arriving events
   * (host intent vs timer tick vs two simultaneous answers) cannot
   * interleave their check-then-write sections.
   */
  serial: Promise<void>;
}

const PHASES: readonly SessionPhase[] = [
  "lobby",
  "show",
  "locked",
  "reveal",
  "leaderboard",
  "ended",
];

const storedSlideProgressSchema = z.record(
  z.string(),
  z.object({
    visitCount: z.number().int().min(0),
    collectionStatus: z.enum(["open", "closed"]),
    correctionVisible: z.boolean(),
    resultsVisible: z.boolean(),
    phase: z.enum(["lobby", "show", "locked", "reveal", "leaderboard", "ended"]),
    slideState: z.record(z.string(), z.unknown()),
    slideEvent: z.unknown(),
    results: z.unknown(),
    shownAt: z.number().nullable(),
  }),
);

// Backed on globalThis so that, whatever module graph loads this file
// (custom server via tsx vs Next's own bundle), the room map is shared.
const globalForRooms = globalThis as unknown as { __rooms?: Map<string, RoomRuntime> };
const rooms = globalForRooms.__rooms ?? new Map<string, RoomRuntime>();
globalForRooms.__rooms = rooms;

export function roomName(sessionId: string): string {
  return `session:${sessionId}`;
}

export function connectedParticipants(room: RoomRuntime): RoomParticipant[] {
  return [...room.participants.values()].filter((p) => p.socketIds.size > 0);
}

export function getRoom(sessionId: string): RoomRuntime | undefined {
  return rooms.get(sessionId);
}

export async function getOrLoadRoom(sessionId: string): Promise<RoomRuntime | undefined> {
  const existing = rooms.get(sessionId);
  if (existing) return existing;
  try {
    return await createRoomFromSession(sessionId);
  } catch (err) {
    console.error(`[realtime] failed to load room for session ${sessionId}:`, err);
    return undefined;
  }
}

export async function getOrLoadOpenRoomByPin(pin: string): Promise<RoomRuntime | undefined> {
  const session = await prisma.gameSession.findFirst({
    where: { pin, status: { not: "ended" } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  return session ? getOrLoadRoom(session.id) : undefined;
}

export async function getOrLoadViewableRoomByPin(pin: string): Promise<RoomRuntime | undefined> {
  const open = await prisma.gameSession.findFirst({
    where: { pin, status: { not: "ended" } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (open) return getOrLoadRoom(open.id);
  const ended = await prisma.gameSession.findFirst({
    where: { pin, status: "ended" },
    orderBy: { endedAt: "desc" },
    select: { id: true, endedAt: true },
  });
  if (!ended || !isEndedSessionViewable(ended.endedAt?.getTime() ?? null, Date.now(), endedSessionGraceMs())) {
    return undefined;
  }
  return getOrLoadRoom(ended.id);
}

export function removeRoom(sessionId: string, expected?: RoomRuntime): void {
  const room = rooms.get(sessionId);
  if (!room || (expected && room !== expected)) return;
  if (room.timerHandle) clearTimeout(room.timerHandle);
  rooms.delete(sessionId);
}

/** All live in-memory rooms (used by the boot timer recovery and the janitor). */
export function listRooms(): RoomRuntime[] {
  return [...rooms.values()];
}

export async function createRoomFromSession(sessionId: string): Promise<RoomRuntime> {
  const session = await prisma.gameSession.findUnique({
    where: { id: sessionId },
    include: { slides: { orderBy: { position: "asc" } } },
  });
  if (!session) throw new Error(`session not found: ${sessionId}`);
  const existing = rooms.get(session.id);
  if (existing) return existing;

  const slides: RuntimeSlide[] = session.slides.map((s) => ({
    id: s.id,
    position: s.position,
    type: s.type,
    timerSeconds: s.timerSeconds === null && hasSlideTimer(s.type)
      ? null
      : effectiveSlideTimer(s.type, s.timerSeconds),
    data: parseSlideData(s.data),
    imageId: s.imageId,
    imageUrl: null,
  }));
  const phase = PHASES.includes(session.phase as SessionPhase)
    ? (session.phase as SessionPhase)
    : "lobby";
  const currentSlide = session.currentSlideIndex === null ? null : slides[session.currentSlideIndex] ?? null;
  const parsedProgress = storedSlideProgressSchema.safeParse(session.slideProgress ?? {});
  const slideProgress = (parsedProgress.success ? parsedProgress.data : {}) as Record<string, SlideProgress>;
  const currentProgress = currentSlide ? slideProgress[currentSlide.id] : undefined;
  const persistedSlideShownAt = currentProgress?.shownAt ?? session.slideShownAt?.getTime() ?? null;
  const slideShownAt = persistedSlideShownAt ?? (
    session.phaseEndsAt && currentSlide?.timerSeconds
      ? session.phaseEndsAt.getTime() - currentSlide.timerSeconds * 1000
      : null
  );
  if (
    currentSlide?.timerSeconds &&
    slideShownAt === null &&
    (phase === "show" || phase === "locked" || phase === "reveal")
  ) {
    console.warn(`[realtime] scoring time origin is uncertain for session ${session.id}`);
  }
  const room: RoomRuntime = {
    pin: session.pin,
    sessionId: session.id,
    deckId: session.deckId,
    ownerId: session.hostId,
    status: session.status,
    phase,
    slideIndex: session.currentSlideIndex,
    slides,
    serverNow: Date.now(),
    phaseEndsAt: session.phaseEndsAt ? session.phaseEndsAt.getTime() : null,
    startSlideId: session.startSlideId ?? null,
    navigationRevision: session.navigationRevision ?? 0,
    navigationMode: session.navigationMode === "review" ? "review" : "live",
    slideProgress,
    hostSocketIds: new Set(),
    startedAt: session.startedAt ? session.startedAt.getTime() : null,
    participants: new Map(),
    answers: new Map(),
    slideShownAt,
    timerHandle: null,
    slideState: currentProgress?.slideState ?? {},
    reactions: emptyReactionCounts(),
    serial: Promise.resolve(),
  };
  rooms.set(session.id, room);
  return room;
}

/**
 * Runs a task on the room's serialization queue: tasks execute one at a
 * time, in arrival order. A rejected task never blocks the queue — the
 * error propagates to the caller of enqueue, and the next task still runs.
 */
export function enqueue<T>(room: RoomRuntime, task: () => Promise<T>): Promise<T> {
  const run = room.serial.then(task, task);
  room.serial = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Rebuilds all non-ended sessions from Postgres. Called once at boot. */
export async function recoverRooms(): Promise<number> {
  const sessions = await prisma.gameSession.findMany({
    where: { status: { not: "ended" } },
    select: { id: true },
  });
  for (const s of sessions) {
    try {
      const room = await createRoomFromSession(s.id);
      const parts = await prisma.participant.findMany({
        where: { sessionId: s.id },
      });
      for (const p of parts) {
        room.participants.set(p.id, {
          id: p.id,
          displayName: p.displayName,
          score: p.score,
          reconnectToken: p.reconnectToken,
          socketIds: new Set(),
          lastReactAt: 0,
          kickedAt: p.kickedAt?.getTime() ?? null,
        });
      }
      const answers = await prisma.answer.findMany({
        where: { participant: { sessionId: s.id } },
      });
      for (const a of answers) {
        let m = room.answers.get(a.slideId);
        if (!m) {
          m = new Map();
          room.answers.set(a.slideId, m);
        }
        m.set(a.participantId, {
          payload: a.payload,
          receivedAt: a.receivedAt.getTime(),
        });
      }
    } catch (err) {
      console.error(`[realtime] failed to recover session ${s.id}:`, err);
    }
  }
  return sessions.length;
}
