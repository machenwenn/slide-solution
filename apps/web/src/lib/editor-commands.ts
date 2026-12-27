import { normalizeSpeakerNote, speakerNoteSchema, type SlideData } from "@slide-solution/shared";
import {
  TITLE_KEY,
  slideSnapshotJson,
  type BusinessChange,
  type DeckDraftStore,
  type SlideBusinessSnapshot,
} from "./deck-draft-store";

// Local undo/redo command layer. Pure TypeScript,
// no React: the history operates on a small applier interface, so the unit
// tests drive it with fakes. The DeckDraftStore remains the single write
// path — commands restore BUSINESS values through the same validation and
// save mechanism as user input, and never carry technical versions, statuses,
// requests or errors.

/** Localized label keys for tooltips (resolved with t() at the UI layer). */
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
export function createStoreApplier(store: DeckDraftStore): CommandApplier {
  return {
    applyTitle: (title) => store.setTitle(title),
    applyNote: (slideId, note) =>
      store.setSpeakerNote(slideId, note ?? "", speakerNoteSchema.safeParse(note ?? "").success),
    applySlide: (slideId, snapshot) =>
      store.setSlideData(
        slideId,
        snapshot.data,
        snapshot.timerSeconds,
        snapshot.valid,
        snapshot.timerText,
        snapshot.imageId,
      ),
  };
}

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

export class CommandHistory {
  private readonly limit: number;
  private readonly groupMs: number;
  private readonly now: () => number;
  private readonly undoStack: CommandEntry[] = [];
  private readonly redoStack: CommandEntry[] = [];
  private openGroup: { key: string; entry: CommandEntry; time: number } | null = null;
  private suspended = false;
  private applying = false;
  private busyCount = 0;
  /** Generation of the stack state: incremented by every effective record.
   *  A replay that finishes after a newer record must NOT push its entry
   *  back to the other stack — the newer change already invalidated it
   *  so no old action is resurrected in Redo. */
  private stackGen = 0;
  /** In-flight replays, awaited by Present/Back. */
  private readonly pendingReplays = new Set<Promise<unknown>>();
  private replayErrorHandler: ((entry: CommandEntry) => void) | undefined;
  private replayListener: ((notice: CommandReplayNotice) => void) | undefined;
  private guard: ((entry: CommandEntry, direction: HistoryDirection) => boolean) | null = null;
  /** Logical → current server identity. A restored slide gets a new server
   *  id; prior commands keep targeting the logical id and resolve through
   *  this map (chains are followed). */
  private readonly identityMap = new Map<string, string>();

  constructor(
    private applier: CommandApplier,
    options: CommandHistoryOptions = {},
  ) {
    this.limit = options.limit ?? 100;
    this.groupMs = options.groupMs ?? 750;
    this.now = options.now ?? (() => Date.now());
    this.replayErrorHandler = options.onReplayError;
  }

  /** Registers the UI announcement for failed replays (the provider creates
   *  the history without options; the editor sets the handler in an effect,
   *  same pattern as the store's setRefetch). */
  setReplayErrorHandler(handler: ((entry: CommandEntry) => void) | undefined): void {
    this.replayErrorHandler = handler;
  }

  setReplayListener(listener: ((notice: CommandReplayNotice) => void) | undefined): void {
    this.replayListener = listener;
  }

  /** Resolves when no replay is in flight. Present and Back await this
   *  before flushing and launching, so a launch never overtakes an undo or
   *  a redo. */
  async waitForIdle(): Promise<void> {
    while (this.pendingReplays.size > 0) {
      await Promise.all([...this.pendingReplays]);
    }
  }

  /** Resolves a logical entity id to its current server identity. */
  resolveEntity(entityId: string): string {
    let id = entityId;
    const seen = new Set<string>();
    while (this.identityMap.has(id) && !seen.has(id)) {
      seen.add(id);
      id = this.identityMap.get(id) as string;
    }
    return id;
  }

  /** Updates the correspondence after a restore created a new server
   *  identity: every prior command targeting the old id now resolves to the
   *  new one. */
  remapEntity(oldId: string, newId: string): void {
    if (oldId !== newId) this.identityMap.set(oldId, newId);
  }

  /** True while an asynchronous (structural) replay is in flight: incompatible
   *  actions are disabled until it reconciles. */
  get busy(): boolean {
    return this.busyCount > 0;
  }

  /** Blocks undo/redo of incompatible entries (e.g. an entity in conflict
   *  until the conflict is resolved). The direction matters: a restore
   *  (undo of a delete, redo of an add) is exactly the replay that must
   *  run while the slide is absent. */
  setGuard(guard: ((entry: CommandEntry, direction: HistoryDirection) => boolean) | null): void {
    this.guard = guard;
  }

  /** Adds structural applier methods (provided by the deck editor, which owns
   *  the tRPC mutations) to the base store applier. */
  extendApplier(extension: Partial<CommandApplier>): void {
    this.applier = { ...this.applier, ...extension };
  }

  private allowed(
    entry: CommandEntry | undefined,
    direction: HistoryDirection,
  ): entry is CommandEntry {
    return this.busyCount === 0 && !!entry && (!this.guard || this.guard(entry, direction));
  }

  get canUndo(): boolean {
    return this.allowed(this.undoStack[this.undoStack.length - 1], "undo");
  }

  get canRedo(): boolean {
    return this.allowed(this.redoStack[this.redoStack.length - 1], "redo");
  }

  get undoLabelKey(): CommandLabelKey | null {
    const entry = this.undoStack[this.undoStack.length - 1];
    return this.allowed(entry, "undo") ? entry.labelKey : null;
  }

  get redoLabelKey(): CommandLabelKey | null {
    const entry = this.redoStack[this.redoStack.length - 1];
    return this.allowed(entry, "redo") ? entry.labelKey : null;
  }

  get undoDepth(): number {
    return this.undoStack.length;
  }

  get redoDepth(): number {
    return this.redoStack.length;
  }

  /** Converts a store business change into a command entry and records it.
   *  No-op changes never reach here (the store only emits real changes). */
  handle(change: BusinessChange): void {
    if (this.applying) return; // never re-record a command during its replay
    this.record(this.buildEntry(change));
  }

  private buildEntry(change: BusinessChange): CommandEntry {
    if (change.kind === "title") {
      const make = (from: string, to: string): CommandEntry => ({
        entityId: TITLE_KEY,
        groupKey: "title",
        labelKey: "editor.action_rename",
        afterValue: to,
        undo: () => this.applier.applyTitle(from),
        redo: () => this.applier.applyTitle(to),
        merge: (next) => {
          const nextAfter = (next as { afterValue: string }).afterValue;
          return from === nextAfter ? null : make(from, nextAfter);
        },
      });
      return make(change.before, change.after);
    }
    if (change.kind === "note") {
      const { slideId } = change;
      const make = (from: string | null, to: string | null): CommandEntry => ({
        entityId: slideId,
        groupKey: `note:${slideId}`,
        labelKey: "editor.action_edit_note",
        afterValue: to,
        undo: () => this.applier.applyNote(this.resolveEntity(slideId), from),
        redo: () => this.applier.applyNote(this.resolveEntity(slideId), to),
        merge: (next) => {
          const nextAfter = (next as { afterValue: string | null }).afterValue;
          return normalizeSpeakerNote(from) === normalizeSpeakerNote(nextAfter)
            ? null
            : make(from, nextAfter);
        },
      });
      return make(change.before, change.after);
    }
    const { slideId, before, after, changedFields } = change;
    const groupKey = `slide:${slideId}:${changedFields.join("+")}`;
    const make = (from: SlideBusinessSnapshot, to: SlideBusinessSnapshot): CommandEntry => ({
      entityId: slideId,
      groupKey,
      labelKey: "editor.action_edit_slide",
      afterValue: to,
      undo: () => this.applier.applySlide(this.resolveEntity(slideId), from),
      redo: () => this.applier.applySlide(this.resolveEntity(slideId), to),
      merge: (next) => {
        const nextAfter = (next as { afterValue: SlideBusinessSnapshot }).afterValue;
        return slideSnapshotJson(from) === slideSnapshotJson(nextAfter)
          ? null
          : make(from, nextAfter);
      },
    });
    return make(before, after);
  }

  /** Records a pre-built entry (used by the deck editor for structural
   *  commands, which are not store emissions). */
  record(entry: CommandEntry): void {
    const now = this.now();
    const open = this.openGroup;
    if (
      open &&
      open.key === entry.groupKey &&
      (this.suspended || now - open.time <= this.groupMs)
    ) {
      // Same field, within the typing window (or during an IME composition):
      // fold into the open entry, keeping the original before value.
      const merged = open.entry.merge(entry);
      if (!merged) {
        // Net no-op (typed back to the original): drop the entry entirely.
        this.removeTop(open.entry);
        this.openGroup = null;
        return;
      }
      this.replaceTop(open.entry, merged);
      this.openGroup = { key: entry.groupKey, entry: merged, time: now };
      this.stackGen += 1;
      return;
    }
    this.undoStack.push(entry);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    // A new effective change clears the redo stack.
    this.redoStack.length = 0;
    this.openGroup = { key: entry.groupKey, entry, time: now };
    this.stackGen += 1;
  }

  private removeTop(entry: CommandEntry): void {
    if (this.undoStack[this.undoStack.length - 1] === entry) this.undoStack.pop();
  }

  private replaceTop(entry: CommandEntry, merged: CommandEntry): void {
    const top = this.undoStack.length - 1;
    if (this.undoStack[top] === entry) this.undoStack[top] = merged;
  }

  /** Closes the current typing group: the next change starts a new entry.
   *  Called on field/slide change, distinct paste, structural command and
   *  undo/redo. */
  closeGroup(): void {
    this.openGroup = null;
  }

  /** Suspends the typing-group clock (IME composition): every interim change
   *  folds into the open group so a validated composition counts as ONE
   *  action. */
  suspend(): void {
    this.suspended = true;
  }

  resume(): void {
    this.suspended = false;
    this.closeGroup();
  }

  /** Replays one entry function, covering synchronous store emissions with
   *  the applying guard and tracking asynchronous (structural) replays with
   *  the busy flag. Returns false when the replay failed. */
  private async replay(fn: () => void | Promise<void>): Promise<boolean> {
    this.busyCount += 1;
    this.applying = true;
    const pending = (async (): Promise<boolean> => {
      try {
        const result = fn();
        // Synchronous store emissions during the call are covered by the guard.
        this.applying = false;
        if (result instanceof Promise) await result;
        return true;
      } catch {
        return false;
      } finally {
        this.applying = false;
        this.busyCount -= 1;
      }
    })();
    this.pendingReplays.add(pending);
    try {
      return await pending;
    } finally {
      this.pendingReplays.delete(pending);
    }
  }

  async undo(): Promise<CommandEntry | null> {
    const entry = this.undoStack[this.undoStack.length - 1];
    if (!this.allowed(entry, "undo")) return null;
    this.undoStack.pop();
    this.closeGroup();
    const gen = this.stackGen;
    this.replayListener?.({ direction: "undo", phase: "before", entry });
    const ok = await this.replay(() => entry.undo());
    if (ok) this.replayListener?.({ direction: "undo", phase: "after", entry });
    if (!ok) {
      // A rejected replay (e.g. a failed restoration) keeps the command
      // available for a retry — no loss, no duplicate — and announces the
      // problem.
      this.undoStack.push(entry);
      this.replayErrorHandler?.(entry);
      return null;
    }
    // An entry moves between stacks only after a successful application,
    // and only if no newer effective change happened during the replay:
    // such a change already invalidated this entry's redo.
    if (this.stackGen === gen) this.redoStack.push(entry);
    return entry;
  }

  async redo(): Promise<CommandEntry | null> {
    const entry = this.redoStack[this.redoStack.length - 1];
    if (!this.allowed(entry, "redo")) return null;
    this.redoStack.pop();
    this.closeGroup();
    const gen = this.stackGen;
    this.replayListener?.({ direction: "redo", phase: "before", entry });
    const ok = await this.replay(() => entry.redo());
    if (ok) this.replayListener?.({ direction: "redo", phase: "after", entry });
    if (!ok) {
      this.redoStack.push(entry);
      this.replayErrorHandler?.(entry);
      return null;
    }
    if (this.stackGen === gen) this.undoStack.push(entry);
    return entry;
  }

  /** Drops every entry targeting the given entity (an explicit server-version
   *  replacement invalidates the incompatible history). */
  invalidateEntity(entityId: string): void {
    // Compare through the identity map after a remap chain: a conflict on
    // the latest identity invalidates incompatible commands targeting every
    // earlier identity on BOTH stacks.
    const resolved = this.resolveEntity(entityId);
    const matches = (entry: CommandEntry | undefined): boolean =>
      !!entry &&
      (entry.entityIds ?? [entry.entityId]).some((id) => this.resolveEntity(id) === resolved);
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      if (matches(this.undoStack[i])) this.undoStack.splice(i, 1);
    }
    for (let i = this.redoStack.length - 1; i >= 0; i--) {
      if (matches(this.redoStack[i])) this.redoStack.splice(i, 1);
    }
    this.closeGroup();
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.closeGroup();
  }
}
