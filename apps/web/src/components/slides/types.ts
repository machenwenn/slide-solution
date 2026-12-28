import type { ComponentType } from "react";
import type { ContentDraftReview } from "@/lib/content-draft";
import type {
  LeaderboardPayload,
  PlayerSnapshot,
  PublicSlide,
  ResultsPayload,
  SessionPhase,
  SessionState,
  SlideData,
  SlideEventPayload,
} from "@slide-solution/shared";

// Client-side slide-type registry. One module per slide type in this folder
// provides its editor + projector + player + host components; the pages only
// look the type up here and render. Adding a slide type never touches the
// pages. See docs/architecture.md §5.

/** A deck slide as loaded by the editor page (typed data). Carries the
 *  private speaker note and the optimistic-concurrency version; both are
 *  owner-only fields, never sent to public/session flows. */
export interface EditorSlide {
  id: string;
  position: number;
  type: string;
  timerSeconds: number | null;
  data: SlideData;
  speakerNotes: string | null;
  version: number;
  /** Stable media reference (V1 contract), preserved through restorations. */
  imageId: string | null;
  contentReview?: ContentDraftReview;
  sourceMediaWritesRequired?: boolean;
}

export interface SlideEditorProps {
  deckId: string;
  slide: EditorSlide;
}

export interface SlideViewProps {
  slide: PublicSlide;
  state: SessionState | PlayerSnapshot;
  phase: SessionPhase;
  results: ResultsPayload | null;
  /** Latest leaderboard (emitted when a "leaderboard" slide becomes current). */
  leaderboard?: LeaderboardPayload | null;
  /** Latest slide:event for the current slide (type-specific, e.g. spin_result). */
  slideEvent: SlideEventPayload | null;
  /** player screen: submit an answer payload */
  onAnswer?: (payload: unknown) => void;
  /** player screen: whether the current answer was already submitted */
  answered?: boolean;
  /** host screen: emit a per-slide host action (host:action) */
  onAction?: (action: string, payload?: unknown) => void;
  busy?: boolean;
}

export interface SlideReadingComponents {
  projector: ComponentType<SlideViewProps>;
  player: ComponentType<SlideViewProps>;
  host: ComponentType<SlideViewProps>;
}

export interface SlideComponents extends SlideReadingComponents {
  editor: ComponentType<SlideEditorProps>;
}

export type RegisteredSlideComponents = SlideReadingComponents | SlideComponents;
