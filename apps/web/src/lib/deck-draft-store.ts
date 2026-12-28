import {
  deckTitleSchema,
  effectiveSlideTimer,
  normalizeSpeakerNote,
  type SlideData,
} from "@slide-solution/shared";
import type { PresentationDocumentV1 } from "@slide-solution/shared";
import { projectDraftDocument, type DraftSlideValues } from "./document-v1-adapter";
import type { ContentDraftReview } from "./content-draft";

// Draft controller for the presentation editor. Pure TypeScript, no React:
// the React binding lives in deck-draft-context.tsx and the unit tests drive
// this class directly with fake timers and deferred mutations.
//
// Model: per entity (deck title, each slide) the store distinguishes the
// last confirmed version, the local draft, the version being sent and the
// errors. Mutations are serialized per entity through a promise queue.
//
// Reliability rules:
// - Acknowledgements update the confirmed reference with the value ACTUALLY
//   persisted (canonical server value) and recompute the dirty marker in
//   BOTH directions against it, so restoring an earlier value can never show
//   "saved" while a newer value is in the database. Newer keystrokes are preserved.
// - Scheduling is decided per slide from the aggregate state: a valid change
//   on either channel (data or note) keeps the work scheduled; an identical
//   re-emission neither cancels nor postpones another channel's write.
// - flushAll drains work that appeared while waiting, and stops cleanly on
//   error, conflict or invalid data, naming the entity concerned.
// - When a write fails with an indeterminate result (the server may have
//   applied it) and the local draft has no unsaved work of its own, the
//   confirmed truth is reloaded before anything declares the work saved.

export type SaveStatus = "saved" | "pending" | "saving" | "invalid" | "error" | "conflict";

// Priority order for aggregation: conflicts and errors first, then invalid
// values, then writes in progress, then pending changes, then saved.
const STATUS_PRIORITY: readonly SaveStatus[] = [
  "conflict",
  "error",
  "invalid",
  "saving",
  "pending",
  "saved",
];

export interface SlideDraftInput {
  id: string;
  data: SlideData;
  timerSeconds: number | null;
  speakerNotes: string | null;
  version: number;
  /** Stable media reference (V1 contract). Optional on input: defaults to
   *  null; preserved through syncs and restorations. */
  imageId?: string | null;
  contentReview?: ContentDraftReview;
  sourceMediaWritesRequired?: boolean;
}

export interface SlideDraftState {
  id: string;
  data: SlideData;
  timerSeconds: number | null;
  /** Raw timer input text. The source of truth for the duration field: an
   *  emptied or momentarily invalid input keeps its exact text here instead
   *  of being silently transformed (e.g. empty becoming zero). */
  timerText: string;
  speakerNotes: string | null;
  /** Stable media reference (V1 contract), preserved across syncs. */
  imageId: string | null;
  contentReview?: ContentDraftReview;
  sourceMediaWritesRequired?: boolean;
  version: number;
  dataDirty: boolean;
  noteDirty: boolean;
  valid: boolean;
  noteValid: boolean;
  /** Last VALID representation of the data/timer channels:
   *  a deleted slide with a momentarily invalid draft is restored from this
   *  representation — invalid data is never sent to the server — while the
   *  raw draft stays recoverable. */
  lastValidData: SlideData;
  lastValidTimerSeconds: number | null;
  lastValidTimerText: string;
  lastValidSpeakerNotes: string | null;
  saving: boolean;
  error: string | null;
  conflict: boolean;
  status: SaveStatus;
}

export interface DeckDraftSnapshot {
  title: string;
  titleVersion: number;
  titleDirty: boolean;
  titleValid: boolean;
  titleSaving: boolean;
  titleError: string | null;
  titleConflict: boolean;
  titleStatus: SaveStatus;
  slides: Readonly<Record<string, SlideDraftState>>;
  order: readonly string[];
  globalStatus: SaveStatus;
  /** True while anything risks being lost (unsaved, in flight or failing). */
  dirty: boolean;
}

/** Mutation responses carry the value ACTUALLY persisted (canonical server
 *  value after normalization) plus the new version, so the store can
 *  reconcile its confirmed reference without a write loop. */
export interface DeckDraftMutations {
  updateSlide(input: {
    deckId: string;
    slideId: string;
    data: SlideData;
    timerSeconds: number | null;
    imageId?: string | null;
    graphicConversionUndo?: boolean;
    version: number;
  }): Promise<{ version: number; data: SlideData; timerSeconds: number | null; imageId?: string | null }>;
  updateSpeakerNote(input: {
    deckId: string;
    slideId: string;
    note: string | null;
    version: number;
  }): Promise<{ version: number; speakerNotes: string | null }>;
  renameDeck(input: {
    id: string;
    title: string;
    version: number;
  }): Promise<{ version: number; title: string }>;
}

export interface DeckDraftServerState {
  title: string;
  titleVersion: number;
  slides: readonly SlideDraftInput[];
}

/** Intent memorized per write channel. */
interface ChannelIntent {
  /** Generation of the latest effective user input on this channel. */
  gen: number;
  /** Generation whose value is in flight (null when no send is in flight). */
  sentGen: number | null;
  /** Canonical value of the in-flight send (data: canonical JSON, note/title: normalized string). */
  sentValue: string | null;
  /** Version the in-flight send used. */
  sentVersion: number;
  /** An indeterminate outcome is being verified (or awaits an explicit retry). */
  verifying: boolean;
}

export interface DeckDraftStoreOptions {
  deckId: string;
  title: string;
  titleVersion: number;
  slides: readonly SlideDraftInput[];
  mutations: DeckDraftMutations;
  debounceMs?: number;
  /** Classifies a mutation failure as a version conflict. Defaults to a
   *  heuristic over tRPC-shaped errors. */
  isConflict?: (error: unknown) => boolean;
  /** Reloads the confirmed server state. Invoked after an indeterminate
   *  write failure (response lost) when the local draft has no unsaved work
   *  of its own, so the truth is reloaded before declaring anything saved. */
  refetch?: () => Promise<DeckDraftServerState>;
}

export interface FlushResult {
  ok: boolean;
  firstProblemSlideId: string | null;
}

/** Business snapshot of a slide's data channel, captured for the command
 *  history (undo/redo restore BUSINESS values only — never technical
 *  versions, statuses, requests or errors). */
export interface SlideBusinessSnapshot {
  data: SlideData;
  timerSeconds: number | null;
  timerText: string;
  valid: boolean;
  imageId?: string | null;
}

/** A business change applied through the store's input methods. Server
 *  acknowledgements, selections and technical syncs never emit these, so
 *  they never create history entries. */
export type BusinessChange =
  | {
      kind: "title";
      before: string;
      after: string;
      beforeValid: boolean;
      afterValid: boolean;
    }
  | {
      kind: "note";
      slideId: string;
      before: string | null;
      after: string | null;
      beforeValid: boolean;
      afterValid: boolean;
    }
  | {
      kind: "slide";
      slideId: string;
      before: SlideBusinessSnapshot;
      after: SlideBusinessSnapshot;
      changedFields: string[];
    };

export type BusinessChangeListener = (change: BusinessChange) => void;

/** Structural comparison of two slide business snapshots (key-order
 *  independent, array-order sensitive, timer text included). */
export function slideSnapshotJson(s: SlideBusinessSnapshot): string {
  return dataJson(s.data, s.timerSeconds, s.timerText, s.imageId ?? null);
}

/** Snapshot key of the deck-title entity (used for forced title reloads). */
export const TITLE_KEY = "$title";
/** Bound on flushAll drain rounds: a continuously typing user must not keep
 *  the flush alive forever. */
const FLUSH_MAX_ROUNDS = 100;

function defaultIsConflict(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { code?: unknown; data?: { code?: unknown } };
  if (e.code === "CONFLICT") return true;
  if (e.data && typeof e.data === "object" && e.data.code === "CONFLICT") return true;
  return false;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface StatusFields {
  dataDirty: boolean;
  noteDirty: boolean;
  valid: boolean;
  noteValid: boolean;
  saving: boolean;
  error: string | null;
  conflict: boolean;
}

function slideStatus(d: StatusFields): SaveStatus {
  if (d.conflict) return "conflict";
  if (d.error) return "error";
  if ((d.dataDirty && !d.valid) || (d.noteDirty && !d.noteValid)) return "invalid";
  if (d.saving) return "saving";
  if (d.dataDirty || d.noteDirty) return "pending";
  return "saved";
}

/** Structural equality independent of object key order; array order is
 *  significant (answer options keep their meaning by position). Mirrors
 *  JSON.stringify semantics for undefined (dropped in objects, null in
 *  arrays) so it can replace it for comparison purposes. */
export function stableStringify(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) {
    return "[" + value.map((v) => stableStringify(v)).join(",") + "]";
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return "{" + entries.map(([k, v]) => JSON.stringify(k) + ":" + stableStringify(v)).join(",") + "}";
}

// Cache full serializations per data object identity: acknowledgements and
// scheduling compare the same references repeatedly.
const dataJsonCache = new WeakMap<object, string>();

/** Display text of the timer channel: the raw persisted value, or the type
 *  default for legacy slides saved without a duration (the editor shows the
 *  effective value there). No-timer types always render empty. */
export function timerTextOf(data: SlideData, timerSeconds: number | null): string {
  const effective = effectiveSlideTimer(data.type, timerSeconds);
  return effective == null ? "" : String(effective);
}

function draftTimerValue(data: SlideData, timerSeconds: number | null, timerText?: string) {
  if (data.type === "content") return { timerSeconds: null, timerText: "" };
  return { timerSeconds, timerText: timerText ?? timerTextOf(data, timerSeconds) };
}

function hasGraphicField(data: SlideData): boolean {
  return data.type === "content" && data.graphic !== undefined;
}

function graphicSchemaVersion(data: SlideData): number {
  return data.type === "content" && data.graphic !== undefined ? data.graphic.schemaVersion : 0;
}

function dataJson(
  data: SlideData,
  timerSeconds: number | null,
  timerText?: string,
  imageId?: string | null,
): string {
  let json = dataJsonCache.get(data);
  if (json === undefined) {
    json = stableStringify(data);
    dataJsonCache.set(data, json);
  }
  return json + "|" + String(timerSeconds) + "|" + (timerText ?? timerTextOf(data, timerSeconds)) + "|" + String(imageId ?? null);
}

/** Top-level business fields that changed between two data payloads, plus
 *  "timer" when the raw duration text changed. Used to group successive
 *  keystrokes of the SAME field into one history entry. */
function changedDataFields(
  before: SlideData,
  after: SlideData,
  beforeTimerText: string,
  afterTimerText: string,
): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const fields: string[] = [];
  for (const key of keys) {
    const b = (before as Record<string, unknown>)[key];
    const a = (after as Record<string, unknown>)[key];
    if (Array.isArray(b) && Array.isArray(a)) {
      // Each array item is its OWN logical field: two options
      // of a quiz are two distinct fields even though they share the array,
      // so editing one then the other creates two history entries.
      const len = Math.max(b.length, a.length);
      for (let i = 0; i < len; i++) {
        if (stableStringify(b[i] ?? null) !== stableStringify(a[i] ?? null)) {
          fields.push(`${key}[${i}]`);
        }
      }
      continue;
    }
    if (stableStringify(b) !== stableStringify(a)) fields.push(key);
  }
  if (beforeTimerText !== afterTimerText) fields.push("timer");
  return fields.sort();
}

export class DeckDraftStore {
  private readonly deckId: string;
  private mutations: DeckDraftMutations;
  private readonly debounceMs: number;
  private readonly isConflict: (error: unknown) => boolean;
  private refetch?: () => Promise<DeckDraftServerState>;
  private readonly listeners = new Set<() => void>();
  private readonly businessListeners = new Set<BusinessChangeListener>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly queues = new Map<string, Promise<void>>();
  // Last confirmed payloads (canonical persisted values), used for change
  // detection and acknowledgement comparison.
  private readonly confirmedData = new Map<string, string>();
  private readonly confirmedGraphic = new Map<string, boolean>();
  private readonly confirmedGraphicVersion = new Map<string, number>();
  private readonly confirmedNote = new Map<string, string | null>();
  private confirmedTitle: string;
  private snapshot: DeckDraftSnapshot;
  private disposed = false;
  private rebasing = false;
  private disposeTimer: ReturnType<typeof setTimeout> | null = null;

  // Per-channel intent tracking preserves intent after a lost response. Each
  // write channel — slide data, slide note, title —
  // memorizes the generation of the latest user input, the value and version
  // of the in-flight send, and whether an indeterminate outcome is being
  // verified. Returning to the confirmed value DURING a send expresses a
  // newer intent even when the local dirty computation reads false, so the
  // reconciliation compares the re-read server value against the WANTED
  // value, the SENT value and the last confirmation — never overwrites the
  // draft blindly.
  private readonly intents = new Map<string, ChannelIntent>();

  private intent(channelKey: string): ChannelIntent {
    let intent = this.intents.get(channelKey);
    if (!intent) {
      intent = { gen: 0, sentGen: null, sentValue: null, sentVersion: 0, verifying: false };
      this.intents.set(channelKey, intent);
    }
    return intent;
  }

  constructor(opts: DeckDraftStoreOptions) {
    this.deckId = opts.deckId;
    this.mutations = opts.mutations;
    this.debounceMs = opts.debounceMs ?? 600;
    this.isConflict = opts.isConflict ?? defaultIsConflict;
    this.refetch = opts.refetch;
    this.confirmedTitle = opts.title;
    const slides: Record<string, SlideDraftState> = {};
    const order: string[] = [];
    for (const s of opts.slides) {
      slides[s.id] = {
        id: s.id,
        data: s.data,
        timerSeconds: s.timerSeconds,
        timerText: timerTextOf(s.data, s.timerSeconds),
        speakerNotes: s.speakerNotes,
        imageId: s.imageId ?? null,
        contentReview: s.contentReview,
        sourceMediaWritesRequired: s.sourceMediaWritesRequired,
        version: s.version,
        dataDirty: false,
        noteDirty: false,
        valid: true,
        noteValid: true,
        lastValidData: s.data,
        lastValidTimerSeconds: s.timerSeconds,
        lastValidTimerText: timerTextOf(s.data, s.timerSeconds),
        lastValidSpeakerNotes: s.speakerNotes,
        saving: false,
        error: null,
        conflict: false,
        status: "saved",
      };
      order.push(s.id);
      this.confirmedData.set(s.id, dataJson(s.data, s.timerSeconds, undefined, s.imageId ?? null));
      this.confirmedGraphic.set(s.id, hasGraphicField(s.data));
      this.confirmedGraphicVersion.set(s.id, graphicSchemaVersion(s.data));
      this.confirmedNote.set(s.id, normalizeSpeakerNote(s.speakerNotes));
    }
    this.snapshot = {
      title: opts.title,
      titleVersion: opts.titleVersion,
      titleDirty: false,
      titleValid: true,
      titleSaving: false,
      titleError: null,
      titleConflict: false,
      titleStatus: "saved",
      slides,
      order,
      globalStatus: "saved",
      dirty: false,
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Subscribes to business changes applied through the input methods
   *  (setTitle, setSpeakerNote, setSlideData). Acknowledgements, server
   *  syncs and selections never emit. Returns the unsubscribe function. */
  onBusinessChange = (listener: BusinessChangeListener): (() => void) => {
    this.businessListeners.add(listener);
    return () => this.businessListeners.delete(listener);
  };

  private emitBusinessChange(change: BusinessChange): void {
    for (const listener of this.businessListeners) listener(change);
  }

  /** Replaces the mutation functions (the React binding wires the latest
   *  tRPC mutateAsync identities after mount, before any user input). */
  setMutations(mutations: DeckDraftMutations): void {
    this.mutations = mutations;
  }

  /** Wires the confirmed-state reload used after indeterminate write
   *  failures (same post-mount wiring pattern as setMutations). */
  setRefetch(refetch: () => Promise<DeckDraftServerState>): void {
    this.refetch = refetch;
  }

  getSnapshot = (): DeckDraftSnapshot => this.snapshot;

  /**
   * The current business document, projected through the canonical V1
   * contract. Returns null while any value is invalid or
   * conflicted: raw invalid input stays in the draft, correctable, and
   * blocks the launch — it never reaches the validated document. Technical
   * versions are NOT part of the document; they stay in the synchronization
   * layer. The projection is derived on demand, never a second mutable
   * document held in parallel.
   */
  getDocument(): PresentationDocumentV1 | null {
    const s = this.snapshot;
    if (!s.titleValid || !deckTitleSchema.safeParse(s.title).success) return null;
    const slides: Record<string, DraftSlideValues> = {};
    for (const id of s.order) {
      const d = s.slides[id];
      if (!d || !d.valid || !d.noteValid || d.conflict) return null;
      slides[id] = {
        id: d.id,
        data: d.data,
        timerSeconds: d.timerSeconds,
        speakerNotes: d.speakerNotes,
        imageId: d.imageId,
      };
    }
    try {
      return projectDraftDocument({
        deckId: this.deckId,
        title: s.title,
        order: s.order,
        slides,
      });
    } catch {
      return null;
    }
  }

  /** Cancels a pending definitive disposal. Called on every provider effect
   *  setup: the StrictMode remount that follows a simulated cleanup
   *  re-attaches synchronously, before the deferred disposal can fire. */
  attach(): void {
    if (this.disposeTimer) {
      clearTimeout(this.disposeTimer);
      this.disposeTimer = null;
    }
  }

  /** Reversible cleanup: schedules the definitive disposal on the next tick.
   *  A synchronous re-setup (StrictMode installation cycle) cancels it via
   *  attach(); a real unmount lets it fire, releasing subscriptions and
   *  delays for good. Separates reversible subscription handling from
   *  definitive store destruction. */
  detach(): void {
    if (this.disposeTimer) clearTimeout(this.disposeTimer);
    this.disposeTimer = setTimeout(() => {
      this.disposeTimer = null;
      this.dispose();
    }, 0);
  }

  dispose(): void {
    this.disposed = true;
    if (this.disposeTimer) {
      clearTimeout(this.disposeTimer);
      this.disposeTimer = null;
    }
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.listeners.clear();
    this.businessListeners.clear();
  }

  /** Applies fn to a copy of the current draft and installs it immutably. */
  private mutateSlide(slideId: string, fn: (d: SlideDraftState) => void): SlideDraftState | undefined {
    const d = this.snapshot.slides[slideId];
    if (!d) return undefined;
    const copy = { ...d };
    fn(copy);
    this.snapshot = { ...this.snapshot, slides: { ...this.snapshot.slides, [slideId]: copy } };
    return copy;
  }

  private mutateTitle(fn: (s: DeckDraftSnapshot) => void): void {
    const copy = { ...this.snapshot };
    fn(copy);
    this.snapshot = copy;
  }

  private publish(): void {
    if (this.disposed) return;
    this.snapshot = this.computeSnapshot();
    for (const listener of this.listeners) listener();
  }

  private computeSnapshot(): DeckDraftSnapshot {
    const prev = this.snapshot;
    const slides: Record<string, SlideDraftState> = {};
    const statuses: SaveStatus[] = [];
    let dirty = prev.titleDirty || prev.titleSaving;
    for (const id of prev.order) {
      const d = prev.slides[id];
      if (!d) continue;
      const status = slideStatus(d);
      slides[id] = { ...d, status };
      statuses.push(status);
      if (d.dataDirty || d.noteDirty || d.saving) dirty = true;
    }
    const titleStatus = slideStatus({
      dataDirty: prev.titleDirty,
      noteDirty: false,
      valid: prev.titleValid,
      noteValid: true,
      saving: prev.titleSaving,
      error: prev.titleError,
      conflict: prev.titleConflict,
    });
    statuses.push(titleStatus);
    let globalStatus: SaveStatus = "saved";
    for (const candidate of STATUS_PRIORITY) {
      if (statuses.includes(candidate)) {
        globalStatus = candidate;
        break;
      }
    }
    return { ...prev, slides, titleStatus, globalStatus, dirty };
  }

  // --- Draft inputs -------------------------------------------------------

  /** Local data/timer edit. Invalid drafts are kept locally and never sent.
   *  The dirty marker compares against the confirmed reference in both
   *  directions, so returning to the confirmed value cleans the entity while
   *  diverging from it (after an in-flight write landed) marks it dirty. */
  setSlideData(
    slideId: string,
    data: SlideData,
    timerSeconds: number | null,
    valid: boolean,
    timerText?: string,
    imageId?: string | null,
    historyFields?: readonly string[],
  ): void {
    const d = this.snapshot.slides[slideId];
    if (!d) return;
    const nextTimer = draftTimerValue(data, timerSeconds, timerText);
    const nextImageId = imageId === undefined ? d.imageId : imageId;
    const json = dataJson(data, nextTimer.timerSeconds, nextTimer.timerText, nextImageId);
    const changed = json !== dataJson(d.data, d.timerSeconds, d.timerText, d.imageId);
    if (changed) this.intent(`${slideId}:data`).gen += 1;
    const dataDirty = json !== this.confirmedData.get(slideId);
    const before: SlideBusinessSnapshot = {
      data: d.data,
      timerSeconds: d.timerSeconds,
      timerText: d.timerText,
      valid: d.valid,
      imageId: d.imageId,
    };
    this.mutateSlide(slideId, (copy) => {
      if (changed) {
        copy.contentReview = undefined;
        copy.sourceMediaWritesRequired = undefined;
      }
      copy.data = data;
      copy.timerSeconds = nextTimer.timerSeconds;
      copy.timerText = nextTimer.timerText;
      copy.imageId = nextImageId;
      copy.valid = valid;
      copy.dataDirty = dataDirty;
      if (valid) {
        copy.lastValidData = data;
        copy.lastValidTimerSeconds = nextTimer.timerSeconds;
        copy.lastValidTimerText = nextTimer.timerText;
      }
      if (!copy.conflict) copy.error = null;
    });
    this.updateSchedule(slideId, changed);
    this.publish();
    if (changed) {
      const changedFields = historyFields
        ? [...historyFields]
        : changedDataFields(before.data, data, before.timerText, nextTimer.timerText);
      if (d.imageId !== nextImageId && !changedFields.includes("imageId")) changedFields.push("imageId");
      this.emitBusinessChange({
        kind: "slide",
        slideId,
        before,
        after: {
          data,
          timerSeconds: nextTimer.timerSeconds,
          timerText: nextTimer.timerText,
          valid,
          imageId: nextImageId,
        },
        changedFields: changedFields.sort(),
      });
    }
  }

  /** Local note edit, independent from the data channel: a valid note saves
   *  even while the form is momentarily invalid. Notes compare after the
   *  common normalization (whitespace-only equals null). */
  setSpeakerNote(slideId: string, note: string, valid = true): void {
    const d = this.snapshot.slides[slideId];
    if (!d) return;
    const changed = note !== d.speakerNotes;
    if (changed) this.intent(`${slideId}:note`).gen += 1;
    const noteDirty = normalizeSpeakerNote(note) !== this.confirmedNote.get(slideId);
    const before = d.speakerNotes;
    const beforeValid = d.noteValid;
    this.mutateSlide(slideId, (copy) => {
      copy.speakerNotes = note;
      copy.noteValid = valid;
      copy.noteDirty = noteDirty;
      if (valid) copy.lastValidSpeakerNotes = note;
      if (!copy.conflict) copy.error = null;
    });
    this.updateSchedule(slideId, changed);
    this.publish();
    // Emit only for a business-relevant change: whitespace-only and null are
    // the same note after the common normalization.
    if (normalizeSpeakerNote(before) !== normalizeSpeakerNote(note)) {
      this.emitBusinessChange({
        kind: "note",
        slideId,
        before,
        after: note,
        beforeValid,
        afterValid: valid,
      });
    }
  }

  setTitle(title: string): void {
    const changed = title !== this.snapshot.title;
    if (changed) this.intent(TITLE_KEY).gen += 1;
    const valid = deckTitleSchema.safeParse(title).success;
    const titleDirty = title !== this.confirmedTitle;
    const before = this.snapshot.title;
    const beforeValid = this.snapshot.titleValid;
    this.mutateTitle((copy) => {
      copy.title = title;
      copy.titleValid = valid;
      copy.titleDirty = titleDirty;
      if (!copy.titleConflict) copy.titleError = null;
    });
    this.updateSchedule(TITLE_KEY, changed);
    this.publish();
    if (changed) {
      this.emitBusinessChange({
        kind: "title",
        before,
        after: title,
        beforeValid,
        afterValid: valid,
      });
    }
  }

  // --- Save pumping -------------------------------------------------------

  private clearTimer(key: string): void {
    const timer = this.timers.get(key);
    if (timer) clearTimeout(timer);
    this.timers.delete(key);
  }

  private schedulePump(key: string): void {
    this.clearTimer(key);
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        void this.pump(key);
      }, this.debounceMs),
    );
  }

  /** Centralized per-entity scheduling decision. A valid change on EITHER
   *  channel keeps the work scheduled; an invalid channel never blocks the
   *  other valid one. `reset` (a real value change) restarts the debounce
   *  window; an identical re-emission leaves an existing schedule untouched
   *  so it can neither cancel nor indefinitely postpone another write. */
  private updateSchedule(key: string, reset: boolean): void {
    if (this.disposed) return;
    const shouldSend =
      key === TITLE_KEY
        ? this.snapshot.titleDirty &&
          this.snapshot.titleValid &&
          !this.snapshot.titleConflict
        : (() => {
            const d = this.snapshot.slides[key];
            return (
              !!d &&
              !d.conflict &&
              ((d.dataDirty && d.valid) || (d.noteDirty && d.noteValid))
            );
          })();
    if (!shouldSend) {
      this.clearTimer(key);
      return;
    }
    if (reset || !this.timers.has(key)) this.schedulePump(key);
  }

  /** Serializes behind any in-flight mutation for the same entity. */
  private pump(key: string): Promise<void> {
    this.clearTimer(key);
    const prev = this.queues.get(key) ?? Promise.resolve();
    const run = prev.then(() => this.pumpNow(key));
    this.queues.set(
      key,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }

  private async pumpNow(key: string): Promise<void> {
    if (this.disposed) return;
    if (key === TITLE_KEY) return this.pumpTitleNow();
    const d = this.snapshot.slides[key];
    if (!d) return;
    const jobs: Array<{ channel: "data" | "note"; run: () => Promise<void> }> = [];
    if (d.dataDirty && d.valid && !d.conflict) {
      const dataSnapshot = d.data;
      const timerSnapshot = d.timerSeconds;
      const timerTextSnapshot = d.timerText;
      const imageIdSnapshot = d.imageId;
      const graphicConversionUndo = this.confirmedGraphic.get(key) === true &&
        dataSnapshot.type === "content" && (
          dataSnapshot.graphic === undefined || (
            this.confirmedGraphicVersion.get(key) === 2 && graphicSchemaVersion(dataSnapshot) === 1
          )
        );
      const sentJson = dataJson(dataSnapshot, timerSnapshot, timerTextSnapshot, imageIdSnapshot);
      const dataIntent = this.intent(this.channelKey(key, "data"));
      jobs.push({
        channel: "data",
        run: async () => {
          // Memorize the send context for a possible indeterminate outcome.
          dataIntent.sentGen = dataIntent.gen;
          dataIntent.sentValue = dataJson(dataSnapshot, timerSnapshot, undefined, imageIdSnapshot);
          dataIntent.sentVersion = this.snapshot.slides[key]?.version ?? d.version;
          const res = await this.mutations.updateSlide({
            deckId: this.deckId,
            slideId: key,
            data: dataSnapshot,
            timerSeconds: timerSnapshot,
            imageId: imageIdSnapshot,
            graphicConversionUndo,
            version: this.snapshot.slides[key]?.version ?? d.version,
          });
          if (this.disposed) return;
          dataIntent.sentGen = null;
          dataIntent.sentValue = null;
          dataIntent.verifying = false;
        // Confirmed reference = the value ACTUALLY persisted (canonical).
        const canonicalTimerText = timerTextOf(res.data, res.timerSeconds);
        const confirmedImageId = res.imageId === undefined ? imageIdSnapshot : res.imageId;
        const canonicalJson = dataJson(res.data, res.timerSeconds, canonicalTimerText, confirmedImageId);
        this.confirmedData.set(key, canonicalJson);
        this.confirmedGraphic.set(key, hasGraphicField(res.data));
        this.confirmedGraphicVersion.set(key, graphicSchemaVersion(res.data));
        this.mutateSlide(key, (copy) => {
          copy.version = res.version;
          if (dataJson(copy.data, copy.timerSeconds, copy.timerText, copy.imageId) === sentJson) {
            // No newer keystroke: adopt the canonical persisted value so
            // server normalization cannot cause a write loop.
            copy.data = res.data;
            copy.timerSeconds = res.timerSeconds;
            copy.timerText = canonicalTimerText;
            copy.imageId = confirmedImageId;
            copy.dataDirty = false;
          } else {
            // Newer keystrokes are preserved; recompute dirty in both
            // directions against the new confirmed reference.
            copy.dataDirty =
              dataJson(copy.data, copy.timerSeconds, copy.timerText, copy.imageId) !== canonicalJson;
          }
          copy.error = null;
        });
        },
      });
    }
    if (d.noteDirty && d.noteValid && !d.conflict) {
      const noteSnapshot = normalizeSpeakerNote(d.speakerNotes);
      const noteIntent = this.intent(this.channelKey(key, "note"));
      jobs.push({
        channel: "note",
        run: async () => {
          noteIntent.sentGen = noteIntent.gen;
          noteIntent.sentValue = noteSnapshot ?? "";
          noteIntent.sentVersion = this.snapshot.slides[key]?.version ?? d.version;
          const res = await this.mutations.updateSpeakerNote({
            deckId: this.deckId,
            slideId: key,
            note: noteSnapshot,
            version: this.snapshot.slides[key]?.version ?? d.version,
          });
          if (this.disposed) return;
          noteIntent.sentGen = null;
          noteIntent.sentValue = null;
          noteIntent.verifying = false;
          const canonical = normalizeSpeakerNote(res.speakerNotes);
        this.confirmedNote.set(key, canonical);
        this.mutateSlide(key, (copy) => {
          copy.version = res.version;
          if (normalizeSpeakerNote(copy.speakerNotes) === noteSnapshot) {
            copy.speakerNotes = res.speakerNotes ?? "";
            copy.noteDirty = false;
          } else {
            copy.noteDirty = normalizeSpeakerNote(copy.speakerNotes) !== canonical;
          }
          copy.error = null;
        });
        },
      });
    }
    if (jobs.length === 0) {
      this.publish();
      return;
    }
    this.mutateSlide(key, (copy) => {
      copy.saving = true;
    });
    this.publish();
    for (const job of jobs) {
      try {
        await job.run();
      } catch (error) {
        if (this.disposed) return;
        const conflict = this.isConflict(error);
        const intent = this.intent(this.channelKey(key, job.channel));
        if (conflict) {
          // A CONFLICT proves the send did not land: no verification needed.
          intent.sentGen = null;
          intent.sentValue = null;
          intent.verifying = false;
        }
        this.mutateSlide(key, (copy) => {
          copy.saving = false;
          copy.error = errorMessage(error);
          if (conflict) copy.conflict = true;
        });
        this.publish();
        if (!conflict) this.reconcileIndeterminate(key);
        return;
      }
    }
    this.mutateSlide(key, (copy) => {
      copy.saving = false;
    });
    this.publish();
    // Changes that arrived during the request are coalesced into a follow-up
    // send of the latest state (scheduled centrally, never postponed by
    // identical re-emissions).
    this.updateSchedule(key, false);
  }

  private async pumpTitleNow(): Promise<void> {
    const s = this.snapshot;
    if (!s.titleDirty || !s.titleValid || s.titleConflict) {
      this.publish();
      return;
    }
    const titleSnapshot = s.title;
    const version = s.titleVersion;
    const titleIntent = this.intent(TITLE_KEY);
    this.mutateTitle((copy) => {
      copy.titleSaving = true;
    });
    this.publish();
    try {
      titleIntent.sentGen = titleIntent.gen;
      titleIntent.sentValue = titleSnapshot;
      titleIntent.sentVersion = version;
      const res = await this.mutations.renameDeck({
        id: this.deckId,
        title: titleSnapshot,
        version,
      });
      if (this.disposed) return;
      titleIntent.sentGen = null;
      titleIntent.sentValue = null;
      titleIntent.verifying = false;
      this.confirmedTitle = res.title;
      this.mutateTitle((copy) => {
        copy.titleVersion = res.version;
        if (copy.title === titleSnapshot) {
          copy.title = res.title;
          copy.titleDirty = false;
        } else {
          copy.titleDirty = copy.title !== res.title;
        }
        copy.titleError = null;
        copy.titleSaving = false;
      });
    } catch (error) {
      if (this.disposed) return;
      const conflict = this.isConflict(error);
      if (conflict) {
        titleIntent.sentGen = null;
        titleIntent.sentValue = null;
        titleIntent.verifying = false;
      }
      this.mutateTitle((copy) => {
        copy.titleSaving = false;
        copy.titleError = errorMessage(error);
        if (conflict) copy.titleConflict = true;
      });
      this.publish();
      if (!conflict) this.reconcileIndeterminate(TITLE_KEY);
      return;
    }
    this.publish();
    this.updateSchedule(TITLE_KEY, false);
  }

  // --- Indeterminate-outcome reconciliation ---

  /** Canonical key of a write channel: slide data, slide note or title. */
  private channelKey(key: string, channel: "data" | "note" | "title"): string {
    return channel === "title" ? TITLE_KEY : `${key}:${channel}`;
  }

  /** The WANTED value of a channel: the current draft, canonically compared.
   *  Raw invalid input (an emptied duration text) stays out of this
   *  comparison — it keeps the entity invalid and blocks the launch. */
  private channelValue(key: string, channel: "data" | "note" | "title"): string {
    if (channel === "title") return this.snapshot.title;
    const d = this.snapshot.slides[key];
    if (!d) return "";
    return channel === "data"
      ? dataJson(d.data, d.timerSeconds, undefined, d.imageId)
      : (normalizeSpeakerNote(d.speakerNotes) ?? "");
  }

  /** The last confirmed value and version of a channel (synchronization
   *  layer; never part of the document). */
  private channelConfirmed(key: string, channel: "data" | "note" | "title"): { value: string; version: number } {
    if (channel === "title") {
      return { value: this.confirmedTitle, version: this.snapshot.titleVersion };
    }
    const d = this.snapshot.slides[key];
    const version = d?.version ?? 0;
    return channel === "data"
      ? { value: this.confirmedData.get(key) ?? "", version }
      : { value: this.confirmedNote.get(key) ?? "", version };
  }

  /** The server value and version of a channel from a fresh read, or null
   *  when the slide is gone server-side. */
  private channelServerValue(
    fresh: DeckDraftServerState,
    key: string,
    channel: "data" | "note" | "title",
  ): { value: string; version: number } | null {
    if (channel === "title") return { value: fresh.title, version: fresh.titleVersion };
    const row = fresh.slides.find((s) => s.id === key);
    if (!row) return null;
    return channel === "data"
      ? { value: dataJson(row.data, row.timerSeconds, undefined, row.imageId ?? null), version: row.version }
      : { value: normalizeSpeakerNote(row.speakerNotes) ?? "", version: row.version };
  }

  /** Adopts a server-confirmed value and version as the channel's confirmed
   *  reference and recomputes the dirty marker in both directions. The draft
   *  value itself is never overwritten here. */
  private confirmChannel(
    key: string,
    channel: "data" | "note" | "title",
    value: string,
    version: number,
  ): void {
    if (channel === "title") {
      this.confirmedTitle = value;
      this.mutateTitle((copy) => {
        copy.titleVersion = version;
        copy.titleDirty = copy.title !== value;
      });
      return;
    }
    if (channel === "data") {
      this.confirmedData.set(key, value);
      this.mutateSlide(key, (copy) => {
        copy.version = version;
        copy.dataDirty = dataJson(copy.data, copy.timerSeconds, undefined, copy.imageId) !== value;
      });
      return;
    }
    this.confirmedNote.set(key, value === "" ? null : value);
    this.mutateSlide(key, (copy) => {
      copy.version = version;
      copy.noteDirty = (normalizeSpeakerNote(copy.speakerNotes) ?? "") !== value;
    });
  }

  /** Clears the visible error of a channel (never the conflict flag). */
  private clearChannelError(key: string, channel: "data" | "note" | "title"): void {
    if (channel === "title") {
      this.mutateTitle((copy) => {
        if (!copy.titleConflict) copy.titleError = null;
      });
      return;
    }
    this.mutateSlide(key, (copy) => {
      if (!copy.conflict) copy.error = null;
    });
  }

  /** Flags a conflict on a channel: concurrent modification or impossible
   *  attribution. The wanted value is kept; an explicit resolution is
   *  required (content equality alone never proves authorship). */
  private flagChannelConflict(key: string, channel: "data" | "note" | "title"): void {
    if (channel === "title") {
      this.mutateTitle((copy) => {
        copy.titleConflict = true;
        copy.titleError = "Modified in another tab";
      });
      return;
    }
    this.mutateSlide(key, (copy) => {
      copy.conflict = true;
      copy.error = "Modified in another tab";
    });
  }

  /**
   * Reconciles an indeterminate write outcome — the response may have been
   * lost AFTER the server applied it — without ever overwriting the user's
   * newer intent. One re-read serves every channel with a send context;
   * each channel is decided from three memorized values:
   *
   * 1. server === WANTED              -> confirm the wanted value;
   * 2. server === last CONFIRMED with an unchanged version -> our send did
   *    not land: resend the wanted value with the fresh version;
   * 3. server === SENT with version = sent version + 1 -> our send landed
   *    (attributable): adopt it as confirmed and resend the wanted value;
   * 4. anything else                  -> concurrent modification or
   *    impossible attribution: flag a conflict, keep the wanted value.
   *
   * While the outcome is unknown the entity keeps its error status (no false
   * "saved", launch blocked) and Retry re-runs this verification. The
   * reconciliation never emits a business change: no history entry.
   */
  private reconcileIndeterminate(key: string): void {
    if (!this.refetch || this.rebasing || this.disposed) return;
    const channels: Array<"data" | "note" | "title"> =
      key === TITLE_KEY
        ? ["title"]
        : (["data", "note"] as const).filter((c) => {
            const i = this.intents.get(this.channelKey(key, c));
            return !!i && (i.verifying || i.sentGen !== null);
          });
    if (channels.length === 0) return;
    const wanted = new Map(channels.map((c) => [c, this.channelValue(key, c)] as const));
    const sent = new Map(
      channels.map((c) => {
        const i = this.intent(this.channelKey(key, c));
        return [c, { value: i.sentValue, version: i.sentVersion }] as const;
      }),
    );
    const confirmed = new Map(channels.map((c) => [c, this.channelConfirmed(key, c)] as const));
    for (const c of channels) this.intent(this.channelKey(key, c)).verifying = true;
    this.rebasing = true;
    void this.refetch()
      .then((fresh) => {
        if (this.disposed) return;
        const freshSlide = fresh.slides.find((slide) => slide.id === key);
        if (freshSlide) {
          this.confirmedGraphic.set(key, hasGraphicField(freshSlide.data));
          this.confirmedGraphicVersion.set(key, graphicSchemaVersion(freshSlide.data));
        }
        for (const c of channels) {
          const intent = this.intent(this.channelKey(key, c));
          intent.verifying = false;
          intent.sentGen = null;
          intent.sentValue = null;
          const server = this.channelServerValue(fresh, key, c);
          if (!server) continue; // gone server-side: the sync conflict path applies
          const w = wanted.get(c) ?? "";
          const s = sent.get(c) ?? { value: null, version: 0 };
          const cf = confirmed.get(c) ?? { value: "", version: 0 };
          if (server.value === w) {
            // 1. The server already holds what the user wants.
            this.confirmChannel(key, c, server.value, server.version);
            this.clearChannelError(key, c);
            continue;
          }
          if (server.value === cf.value && server.version === cf.version) {
            // 2. Nothing new landed: resend the wanted value, fresh version.
            this.confirmChannel(key, c, server.value, server.version);
            this.clearChannelError(key, c);
            this.updateSchedule(key, true);
            continue;
          }
          if (s.value !== null && server.value === s.value && server.version === s.version + 1) {
            // 3. Our send landed: adopt it as confirmed, resend the wanted value.
            this.confirmChannel(key, c, server.value, server.version);
            this.clearChannelError(key, c);
            this.updateSchedule(key, true);
            continue;
          }
          // 4. Concurrent modification or impossible attribution.
          this.flagChannelConflict(key, c);
        }
        this.publish();
      })
      .catch(() => {
        // Re-read unavailable: keep the intent and the visible error status;
        // Retry re-runs this verification.
        this.publish();
      })
      .finally(() => {
        this.rebasing = false;
      });
  }

  // --- Public flush / retry / sync ----------------------------------------

  /** Immediately sends the valid pending changes of one slide (used when
   *  navigating away from it). Navigation never waits for this. */
  flushSlide(slideId: string): Promise<void> {
    return this.pump(slideId);
  }

  flushTitle(): Promise<void> {
    return this.pump(TITLE_KEY);
  }

  /** First entity blocked by a conflict, error or invalid data, or null. */
  private firstProblem(): FlushResult | null {
    const s = this.snapshot;
    for (const id of s.order) {
      const d = s.slides[id];
      if (!d) continue;
      const status = slideStatus(d);
      if (status === "conflict" || status === "error" || status === "invalid") {
        return { ok: false, firstProblemSlideId: id };
      }
    }
    if (s.titleConflict || s.titleError || (s.titleDirty && !s.titleValid)) {
      return { ok: false, firstProblemSlideId: null };
    }
    return null;
  }

  /** Valid unsaved work or writes still in flight. */
  private hasPendingWork(): boolean {
    const s = this.snapshot;
    if ((s.titleDirty && s.titleValid && !s.titleConflict) || s.titleSaving) return true;
    for (const id of s.order) {
      const d = s.slides[id];
      if (
        d &&
        (d.saving ||
          (!d.conflict && ((d.dataDirty && d.valid) || (d.noteDirty && d.noteValid))))
      ) {
        return true;
      }
    }
    return false;
  }

  /** Flushes every entity and reports whether the deck is fully persisted.
   *  Drains work that appeared while waiting (bounded rounds); stops cleanly
   *  on error, conflict or invalid data, naming the entity concerned. Used
   *  by "Present" and the back navigation guard. */
  async flushAll(): Promise<FlushResult> {
    for (let round = 0; round < FLUSH_MAX_ROUNDS; round++) {
      for (const key of [...this.timers.keys()]) this.clearTimer(key);
      const pumps: Promise<void>[] = [this.pump(TITLE_KEY)];
      for (const id of this.snapshot.order) pumps.push(this.pump(id));
      await Promise.all(pumps);
      const problem = this.firstProblem();
      if (problem) return problem;
      if (!this.hasPendingWork()) return { ok: true, firstProblemSlideId: null };
      // Valid work appeared during the wait: drain it in the next round.
    }
    const s = this.snapshot;
    return { ok: false, firstProblemSlideId: s.order[0] ?? null };
  }

  /** Retries a failed (non-conflict) slide save with the local draft. When
   *  the failed send's outcome is indeterminate, Retry first re-runs the
   *  server verification: a blind resend would use a stale
   *  version and conflict, or worse, overwrite a newer intent. */
  retrySlide(slideId: string): void {
    const d = this.snapshot.slides[slideId];
    if (!d || d.conflict) return;
    const hasSendContext = (["data", "note"] as const).some((c) => {
      const i = this.intents.get(this.channelKey(slideId, c));
      return !!i && (i.verifying || i.sentGen !== null);
    });
    if (hasSendContext && this.refetch) {
      this.reconcileIndeterminate(slideId);
      return;
    }
    this.mutateSlide(slideId, (copy) => {
      copy.error = null;
    });
    this.updateSchedule(slideId, true);
    this.publish();
  }

  retryTitle(): void {
    const s = this.snapshot;
    if (s.titleConflict) return;
    const titleIntent = this.intents.get(TITLE_KEY);
    if (titleIntent && (titleIntent.verifying || titleIntent.sentGen !== null) && this.refetch) {
      this.reconcileIndeterminate(TITLE_KEY);
      return;
    }
    this.mutateTitle((copy) => {
      copy.titleError = null;
    });
    this.updateSchedule(TITLE_KEY, true);
    this.publish();
  }

  /** Re-bases from a fresh server fetch. Dirty or conflicted drafts are
   *  preserved (a cache invalidation never destroys local work); clean
   *  entities take the server values — including entities whose only marker
   *  was an error, since a fresh fetch is the truth after an indeterminate
   *  write. `forceSlideIds` re-bases even dirty slides (explicit conflict
   *  resolution: discard the local copy). Removed slides are dropped and
   *  their pending writes cancelled. */
  syncFromServer(input: {
    title: string;
    titleVersion: number;
    slides: readonly SlideDraftInput[];
    forceSlideIds?: readonly string[];
  }): void {
    const force = new Set(input.forceSlideIds ?? []);
    // An explicit server-version replacement invalidates the memorized send
    // contexts of the reloaded entities: the reconciliation must not act on
    // a send that the user has already discarded.
    for (const id of force) {
      this.intents.delete(this.channelKey(id, "data"));
      this.intents.delete(this.channelKey(id, "note"));
      if (id === TITLE_KEY) this.intents.delete(TITLE_KEY);
    }
    const prev = this.snapshot;
    const slides: Record<string, SlideDraftState> = {};
    const order: string[] = [];
    for (const server of input.slides) {
      order.push(server.id);
      const existing = prev.slides[server.id];
      const keepLocal =
        existing &&
        !force.has(server.id) &&
        (existing.dataDirty || existing.noteDirty || existing.conflict);
      // A late read of a LOWER version than the local draft is ignored: the
      // fetch may have started before another write landed and must never
      // roll the entity back.
      const staleRead =
        existing && !force.has(server.id) && server.version < existing.version;
      if ((keepLocal || staleRead) && existing) {
        slides[server.id] = existing;
        continue;
      }
      if (existing) this.clearTimer(server.id);
      slides[server.id] = {
        id: server.id,
        data: server.data,
        timerSeconds: server.timerSeconds,
        timerText: timerTextOf(server.data, server.timerSeconds),
        speakerNotes: server.speakerNotes,
        imageId: server.imageId ?? null,
        contentReview: server.contentReview,
        sourceMediaWritesRequired: server.sourceMediaWritesRequired,
        version: server.version,
        dataDirty: false,
        noteDirty: false,
        valid: true,
        noteValid: true,
        lastValidData: server.data,
        lastValidTimerSeconds: server.timerSeconds,
        lastValidTimerText: timerTextOf(server.data, server.timerSeconds),
        lastValidSpeakerNotes: server.speakerNotes,
        saving: false,
        error: null,
        conflict: false,
        status: "saved",
      };
      this.confirmedData.set(server.id, dataJson(server.data, server.timerSeconds, undefined, server.imageId ?? null));
      this.confirmedGraphic.set(server.id, hasGraphicField(server.data));
      this.confirmedGraphicVersion.set(server.id, graphicSchemaVersion(server.data));
      this.confirmedNote.set(server.id, normalizeSpeakerNote(server.speakerNotes));
    }
    for (const id of prev.order) {
      if (order.includes(id)) continue;
      const existing = prev.slides[id];
      // A slide that disappeared server-side but carries local unsaved work
      // is NOT silently dropped: it stays visible, flagged as conflicted, so
      // its content remains recoverable until the user explicitly abandons
      // it (force) or confirms a local deletion (dropSlide).
      if (
        existing &&
        !force.has(id) &&
        (existing.dataDirty || existing.noteDirty || existing.conflict)
      ) {
        this.clearTimer(id);
        order.push(id);
        slides[id] = { ...existing, saving: false, conflict: true };
        continue;
      }
      this.clearTimer(id);
      this.confirmedData.delete(id);
      this.confirmedGraphic.delete(id);
      this.confirmedGraphicVersion.delete(id);
      this.confirmedNote.delete(id);
    }
    // Same stale-read guard for the deck title.
    const titleStale = !force.has(TITLE_KEY) && input.titleVersion < prev.titleVersion;
    const titleDirty = prev.titleDirty && !force.has(TITLE_KEY);
    if (!titleDirty && !titleStale) {
      this.clearTimer(TITLE_KEY);
      this.confirmedTitle = input.title;
    }
    const keepPrevTitle = titleDirty || titleStale;
    this.snapshot = {
      ...prev,
      title: keepPrevTitle ? prev.title : input.title,
      titleVersion: keepPrevTitle ? prev.titleVersion : input.titleVersion,
      titleDirty,
      titleValid: titleDirty ? prev.titleValid : true,
      titleSaving: false,
      titleError: titleDirty ? prev.titleError : null,
      titleConflict: titleDirty ? prev.titleConflict : false,
      slides,
      order,
    };
    this.publish();
  }

  /** Re-applies a recovered raw local draft after a restoration: the invalid
   *  text comes back VISIBLE and correctable instead
   *  of being silently lost, while the restoration itself only ever sent the
   *  last valid representation. Silent on purpose: no business change is
   *  emitted, so no history entry is recorded and the redo stack survives.
   *  The draft stays local (invalid values are never saved) and blocks the
   *  launch until corrected. */
  restoreLocalDraft(
    slideId: string,
    draft: {
      data: SlideData;
      timerSeconds: number | null;
      timerText: string;
      valid: boolean;
      speakerNotes: string | null;
      noteValid: boolean;
    },
  ): void {
    const d = this.snapshot.slides[slideId];
    if (!d) return;
    const nextTimer = draftTimerValue(draft.data, draft.timerSeconds, draft.timerText);
    this.mutateSlide(slideId, (copy) => {
      copy.data = draft.data;
      copy.timerSeconds = nextTimer.timerSeconds;
      copy.timerText = nextTimer.timerText;
      copy.valid = draft.valid;
      copy.speakerNotes = draft.speakerNotes;
      copy.noteValid = draft.noteValid;
      copy.dataDirty = dataJson(draft.data, nextTimer.timerSeconds, nextTimer.timerText, d.imageId) !== this.confirmedData.get(slideId);
      copy.noteDirty = normalizeSpeakerNote(draft.speakerNotes) !== this.confirmedNote.get(slideId);
      if (!copy.conflict) copy.error = null;
    });
    this.publish();
  }

  /** Drops a slide draft and cancels its delayed writes (after a confirmed
   *  delete). */
  dropSlide(slideId: string): void {
    this.intents.delete(this.channelKey(slideId, "data"));
    this.intents.delete(this.channelKey(slideId, "note"));
    this.clearTimer(slideId);
    this.confirmedData.delete(slideId);
    this.confirmedGraphic.delete(slideId);
    this.confirmedGraphicVersion.delete(slideId);
    this.confirmedNote.delete(slideId);
    const slides = Object.fromEntries(
      Object.entries(this.snapshot.slides).filter(([key]) => key !== slideId),
    );
    this.snapshot = {
      ...this.snapshot,
      slides,
      order: this.snapshot.order.filter((id) => id !== slideId),
    };
    this.publish();
  }
}
