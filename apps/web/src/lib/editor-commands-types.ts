import type { SlideData } from "@slide-solution/shared";
import type { SlideBusinessSnapshot } from "./deck-draft-store";

export type CommandLabelKey =
  | "editor.action_rename"
  | "editor.action_edit_slide"
  | "editor.action_edit_note"
  | "editor.action_move_slide"
  | "editor.action_add_slide"
  | "editor.action_delete_slide";

/** Replay direction, passed to the guard: the same entry can be compatible
 *  in one direction and not in the other (a restore needs the slide absent,
 *  a delete needs it present). */
export type HistoryDirection = "undo" | "redo";

export interface CommandReplayNotice {
  readonly direction: HistoryDirection;
  readonly phase: "before" | "after";
  readonly entry: CommandEntry;
}

/** Full business content of a slide for structural commands (add/delete
 *  restore): everything needed to re-create the slide server-side. */
export interface StructuralSlideSnapshot {
  type: string;
  /** LAST VALID representation — the only data a restoration may send. */
  data: SlideData;
  timerSeconds: number | null;
  timerText: string;
  speakerNotes: string | null;
  /** Stable media reference (V1 contract), preserved through restoration. */
  imageId: string | null;
  position: number;
  /** Raw local draft captured when it was INVALID: preserved
   *  separately so a restoration never sends invalid data to the server and
   *  never silently loses the text — it is re-applied locally, visible and
   *  correctable, after the restore succeeds. */
  invalidDraft?: {
    data: SlideData;
    timerSeconds: number | null;
    timerText: string;
    valid: boolean;
    speakerNotes: string | null;
    noteValid: boolean;
  };
}

/** One undoable action. `merge` folds a newer same-group entry (successive
 *  keystrokes of the same field) into this one, keeping the ORIGINAL before
 *  value; it returns null when the net effect is a no-op (the user typed
 *  back to the original value), in which case no entry is kept. */
export interface CommandEntry {
  /** Stable logical identity of the target entity (slide id or TITLE_KEY).
   *  Resolved to the current server identity at execution time. */
  entityId: string;
  /** Every logical identity this entry touches: a group
   *  entry (quiz + its automatic leaderboard) lists all its members. Defaults
   *  to [entityId]. Used by the guard and by invalidateEntity — a conflict on
   *  ANY member invalidates the whole group entry, on both stacks. */
  entityIds?: readonly string[];
  /** Typing-group identity: same entity + same field(s). */
  groupKey: string;
  labelKey: CommandLabelKey;
  /** Business value after the action; used to detect net no-ops on merge. */
  readonly afterValue: unknown;
  undo(): void | Promise<void>;
  redo(): void | Promise<void>;
  merge(next: CommandEntry): CommandEntry | null;
}

/** Applies business values back through the store's normal input path.
 *  Structural methods are optional: the deck editor provides them (they need
 *  the tRPC mutations); content replays only need the store. */
export interface CommandApplier {
  applyTitle(title: string): void;
  applyNote(slideId: string, note: string | null): void;
  applySlide(slideId: string, snapshot: SlideBusinessSnapshot): void;
  /** Moves the slide to a new index (server round-trip). The operation key
   *  makes a retried send idempotent. */
  applyMove?(slideId: string, toIndex: number, operationKey: string): Promise<void>;
  /** Deletes the slide server-side (server round-trip). */
  applyDelete?(slideId: string, operationKey: string): Promise<void>;
  /** Re-creates a deleted slide with its full content; resolves with the NEW
   *  server identity (server round-trip). */
  applyRestore?(
    snapshot: StructuralSlideSnapshot,
    logicalId: string,
    operationKey: string,
  ): Promise<string>;
}

/** Builds the applier over a DeckDraftStore: replays go through the same
 *  input methods (and therefore the same validation and save scheduling) as
 *  user typing. */

export interface CommandHistoryOptions {
  /** Maximum number of undoable actions kept in memory. */
  limit?: number;
  /** Typing-group window in ms — independent from the 600ms save debounce. */
  groupMs?: number;
  /** Injectable clock for tests. */
  now?: () => number;
  /** Called when a replay fails: the entry is re-pushed (retry stays
   *  possible) and the UI announces the problem. */
  onReplayError?: (entry: CommandEntry) => void;
}

