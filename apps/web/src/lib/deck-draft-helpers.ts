import {
  effectiveSlideTimer,
  type SlideData,
} from "@slide-solution/shared";

export type SaveStatus = "saved" | "pending" | "saving" | "invalid" | "error" | "conflict";

// Priority order for aggregation: conflicts and errors first, then invalid
// values, then writes in progress, then pending changes, then saved.
export const STATUS_PRIORITY: readonly SaveStatus[] = [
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
export interface ChannelIntent {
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
export const FLUSH_MAX_ROUNDS = 100;

export function defaultIsConflict(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { code?: unknown; data?: { code?: unknown } };
  if (e.code === "CONFLICT") return true;
  if (e.data && typeof e.data === "object" && e.data.code === "CONFLICT") return true;
  return false;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface StatusFields {
  dataDirty: boolean;
  noteDirty: boolean;
  valid: boolean;
  noteValid: boolean;
  saving: boolean;
  error: string | null;
  conflict: boolean;
}

export function slideStatus(d: StatusFields): SaveStatus {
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
export const dataJsonCache = new WeakMap<object, string>();

/** Display text of the timer channel: the raw persisted value, or the type
 *  default for legacy slides saved without a duration (the editor shows the
 *  effective value there). No-timer types always render empty. */
export function timerTextOf(data: SlideData, timerSeconds: number | null): string {
  const effective = effectiveSlideTimer(data.type, timerSeconds);
  return effective == null ? "" : String(effective);
}

export function draftTimerValue(data: SlideData, timerSeconds: number | null, timerText?: string) {
  if (data.type === "content") return { timerSeconds: null, timerText: "" };
  return { timerSeconds, timerText: timerText ?? timerTextOf(data, timerSeconds) };
}

export function dataJson(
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
export function changedDataFields(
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
