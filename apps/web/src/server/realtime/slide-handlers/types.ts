import type { Server, Socket } from "socket.io";
import type {
  NavigationCommand,
  ResultsPayload,
  SessionPhase,
  SessionStatus,
} from "@slide-solution/shared";
import type { RoomRuntime, RuntimeSlide } from "../store";

// Server-side slide-type handlers. One module per slide type (registered in
// index.ts) owns everything type-specific at runtime: how results are built
// (including scoring side effects) and which host actions the slide accepts.
// The engine stays fully generic: it only delegates here. Adding a slide
// type never touches the engine. See docs/architecture.md §5.

export interface AnswerRecord {
  participantId: string;
  payload: unknown;
  receivedAt: number;
}

export interface ScoreTransition {
  fromPhase: SessionPhase;
  fromSlideId: string;
  fromNavigationRevision?: number;
  command?: NavigationCommand;
  status: SessionStatus;
  phase: SessionPhase;
  slideIndex: number | null;
  phaseEndsAt: number | null;
  slideShownAt: number | null;
  startedAt: number | null;
}

export interface ResultsContext {
  room: RoomRuntime;
  slide: RuntimeSlide;
  slideIndex: number;
  answers: AnswerRecord[];
  /** When the revealed slide was shown (speed bonus); set by the engine for leaving-slide results. */
  shownAt?: number;
  scoreTransition?: ScoreTransition;
}

export interface HostActionContext {
  io: Server;
  socket: Socket;
  room: RoomRuntime;
  slide: RuntimeSlide;
  payload: unknown;
}

export interface HostActionOutcome {
  ok: boolean;
  reason?: string;
  /** Merged into room.slideState and broadcast as STATE_DIFF.slideState. */
  slideState?: Record<string, unknown>;
  /** Broadcast to the room as SLIDE_EVENT ({ slideId, name, data }). */
  event?: { name: string; data: unknown };
  /** Re-emit RESULTS for the current slide (e.g. after a highlight). */
  refreshResults?: boolean;
}

export interface SlideHandler {
  /** Builds the RESULTS payload for the slide (aggregate + extras + side effects). */
  buildResults(ctx: ResultsContext): Promise<ResultsPayload>;
  /** Host actions accepted while this slide type is on screen, by action name. */
  hostActions?: Record<
    string,
    (payload: unknown, ctx: HostActionContext) => Promise<HostActionOutcome>
  >;
}
