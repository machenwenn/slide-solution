import {
  deckTitleSchema,
  normalizeSpeakerNote,
  type SlideData,
} from "@slide-solution/shared";

// Draft controller for the presentation editor (spec §7). Pure TypeScript,
// no React: the React binding lives in deck-draft-context.tsx and the unit
// tests drive this class directly with fake timers and deferred mutations.
//
// Model: per entity (deck title, each slide) the store distinguishes the
// last confirmed version, the local draft, the version being sent and the
// errors. Mutations are serialized per entity through a promise queue;
// acknowledgements are tied to the submitted payload so a late response
// never overwrites a newer keystroke; a version mismatch raised by the
// server surfaces as a conflict, never a silent last-write-win.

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
}

export interface SlideDraftState {
  id: string;
  data: SlideData;
  timerSeconds: number | null;
  speakerNotes: string | null;
  version: number;
  dataDirty: boolean;
  noteDirty: boolean;
  valid: boolean;
  noteValid: boolean;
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

export interface DeckDraftMutations {
  updateSlide(input: {
    deckId: string;
    slideId: string;
    data: SlideData;
    timerSeconds: number | null;
    version: number;
  }): Promise<{ version: number }>;
  updateSpeakerNote(input: {
    deckId: string;
    slideId: string;
    note: string | null;
    version: number;
  }): Promise<{ version: number }>;
  renameDeck(input: { id: string; title: string; version: number }): Promise<{ version: number }>;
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
}

export interface FlushResult {
  ok: boolean;
  firstProblemSlideId: string | null;
}

const TITLE_KEY = "$title";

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

function dataJson(data: SlideData, timerSeconds: number | null): string {
  return JSON.stringify({ data, timerSeconds });
}

export class DeckDraftStore {
  private readonly deckId: string;
  private mutations: DeckDraftMutations;
  private readonly debounceMs: number;
  private readonly isConflict: (error: unknown) => boolean;
  private readonly listeners = new Set<() => void>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly queues = new Map<string, Promise<void>>();
  // Last confirmed payloads, used both for change detection (no write when
  // the value is unchanged) and for acknowledgement comparison.
  private readonly confirmedData = new Map<string, string>();
  private readonly confirmedNote = new Map<string, string | null>();
  private confirmedTitle: string;
  private snapshot: DeckDraftSnapshot;
  private disposed = false;

  constructor(opts: DeckDraftStoreOptions) {
    this.deckId = opts.deckId;
    this.mutations = opts.mutations;
    this.debounceMs = opts.debounceMs ?? 600;
    this.isConflict = opts.isConflict ?? defaultIsConflict;
    this.confirmedTitle = opts.title;
    const slides: Record<string, SlideDraftState> = {};
    const order: string[] = [];
    for (const s of opts.slides) {
      slides[s.id] = {
        id: s.id,
        data: s.data,
        timerSeconds: s.timerSeconds,
        speakerNotes: s.speakerNotes,
        version: s.version,
        dataDirty: false,
        noteDirty: false,
        valid: true,
        noteValid: true,
        saving: false,
        error: null,
        conflict: false,
        status: "saved",
      };
      order.push(s.id);
      this.confirmedData.set(s.id, dataJson(s.data, s.timerSeconds));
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

  /** Replaces the mutation functions (the React binding wires the latest
   *  tRPC mutateAsync identities after mount, before any user input). */
  setMutations(mutations: DeckDraftMutations): void {
    this.mutations = mutations;
  }

  getSnapshot = (): DeckDraftSnapshot => this.snapshot;

  dispose(): void {
    this.disposed = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.listeners.clear();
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

  /** Local data/timer edit. No-ops when the value matches the last confirmed
   *  payload (mount, revert). Invalid drafts are kept locally and never sent. */
  setSlideData(slideId: string, data: SlideData, timerSeconds: number | null, valid: boolean): void {
    const d = this.snapshot.slides[slideId];
    if (!d) return;
    const json = dataJson(data, timerSeconds);
    const dataDirty = json !== this.confirmedData.get(slideId);
    this.mutateSlide(slideId, (copy) => {
      copy.data = data;
      copy.timerSeconds = timerSeconds;
      copy.valid = valid;
      copy.dataDirty = dataDirty;
      if (!copy.conflict) copy.error = null;
    });
    if (dataDirty && valid && !d.conflict) this.schedulePump(slideId);
    else if (!dataDirty) this.clearTimer(slideId);
    this.publish();
  }

  /** Local note edit, independent from the data channel: a valid note saves
   *  even while the form is momentarily invalid. */
  setSpeakerNote(slideId: string, note: string, valid = true): void {
    const d = this.snapshot.slides[slideId];
    if (!d) return;
    const normalized = normalizeSpeakerNote(note);
    const noteDirty = normalized !== this.confirmedNote.get(slideId);
    this.mutateSlide(slideId, (copy) => {
      copy.speakerNotes = note;
      copy.noteValid = valid;
      copy.noteDirty = noteDirty;
      if (!copy.conflict) copy.error = null;
    });
    if (noteDirty && valid && !d.conflict) this.schedulePump(slideId);
    else if (!noteDirty) this.clearTimer(slideId);
    this.publish();
  }

  setTitle(title: string): void {
    const valid = deckTitleSchema.safeParse(title).success;
    const titleDirty = title !== this.confirmedTitle;
    this.mutateTitle((copy) => {
      copy.title = title;
      copy.titleValid = valid;
      copy.titleDirty = titleDirty;
      if (!copy.titleConflict) copy.titleError = null;
    });
    if (titleDirty && valid && !this.snapshot.titleConflict) this.schedulePump(TITLE_KEY);
    else if (!titleDirty) this.clearTimer(TITLE_KEY);
    this.publish();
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
    const jobs: Array<() => Promise<void>> = [];
    if (d.dataDirty && d.valid && !d.conflict) {
      const dataSnapshot = d.data;
      const timerSnapshot = d.timerSeconds;
      const json = dataJson(dataSnapshot, timerSnapshot);
      jobs.push(async () => {
        const res = await this.mutations.updateSlide({
          deckId: this.deckId,
          slideId: key,
          data: dataSnapshot,
          timerSeconds: timerSnapshot,
          version: this.snapshot.slides[key]?.version ?? d.version,
        });
        this.confirmedData.set(key, json);
        this.mutateSlide(key, (copy) => {
          copy.version = res.version;
          // Acknowledgement tied to the submitted payload: only clear the
          // dirty flag when no newer keystroke arrived during the request.
          if (dataJson(copy.data, copy.timerSeconds) === json) copy.dataDirty = false;
          copy.error = null;
        });
      });
    }
    if (d.noteDirty && d.noteValid && !d.conflict) {
      const noteSnapshot = normalizeSpeakerNote(d.speakerNotes);
      jobs.push(async () => {
        const res = await this.mutations.updateSpeakerNote({
          deckId: this.deckId,
          slideId: key,
          note: noteSnapshot,
          version: this.snapshot.slides[key]?.version ?? d.version,
        });
        this.confirmedNote.set(key, noteSnapshot);
        this.mutateSlide(key, (copy) => {
          copy.version = res.version;
          if (normalizeSpeakerNote(copy.speakerNotes) === noteSnapshot) copy.noteDirty = false;
          copy.error = null;
        });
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
        await job();
      } catch (error) {
        this.mutateSlide(key, (copy) => {
          copy.saving = false;
          copy.error = errorMessage(error);
          if (this.isConflict(error)) copy.conflict = true;
        });
        this.publish();
        return;
      }
    }
    this.mutateSlide(key, (copy) => {
      copy.saving = false;
    });
    this.publish();
    // Changes that arrived during the request are coalesced into a follow-up
    // send of the latest state.
    const current = this.snapshot.slides[key];
    if (
      current &&
      !current.conflict &&
      ((current.dataDirty && current.valid) || (current.noteDirty && current.noteValid))
    ) {
      this.schedulePump(key);
    }
  }

  private async pumpTitleNow(): Promise<void> {
    const s = this.snapshot;
    if (!s.titleDirty || !s.titleValid || s.titleConflict) {
      this.publish();
      return;
    }
    const titleSnapshot = s.title;
    const version = s.titleVersion;
    this.mutateTitle((copy) => {
      copy.titleSaving = true;
    });
    this.publish();
    try {
      const res = await this.mutations.renameDeck({
        id: this.deckId,
        title: titleSnapshot,
        version,
      });
      this.confirmedTitle = titleSnapshot;
      this.mutateTitle((copy) => {
        copy.titleVersion = res.version;
        if (copy.title === titleSnapshot) copy.titleDirty = false;
        copy.titleError = null;
        copy.titleSaving = false;
      });
    } catch (error) {
      this.mutateTitle((copy) => {
        copy.titleSaving = false;
        copy.titleError = errorMessage(error);
        if (this.isConflict(error)) copy.titleConflict = true;
      });
      this.publish();
      return;
    }
    this.publish();
    const current = this.snapshot;
    if (current.titleDirty && current.titleValid && !current.titleConflict) {
      this.schedulePump(TITLE_KEY);
    }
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

  /** Flushes every entity and reports whether the deck is fully persisted.
   *  Used by "Present" and the back navigation guard. */
  async flushAll(): Promise<FlushResult> {
    for (const key of [...this.timers.keys()]) this.clearTimer(key);
    const pumps: Promise<void>[] = [this.pump(TITLE_KEY)];
    for (const id of this.snapshot.order) pumps.push(this.pump(id));
    await Promise.all(pumps);
    const s = this.snapshot;
    for (const id of s.order) {
      const d = s.slides[id];
      if (!d) continue;
      const status = slideStatus(d);
      if (
        status === "conflict" ||
        status === "error" ||
        status === "invalid" ||
        d.dataDirty ||
        d.noteDirty ||
        d.saving
      ) {
        return { ok: false, firstProblemSlideId: id };
      }
    }
    if (
      s.titleConflict ||
      s.titleError ||
      s.titleDirty ||
      s.titleSaving
    ) {
      return { ok: false, firstProblemSlideId: null };
    }
    return { ok: true, firstProblemSlideId: null };
  }

  /** Retries a failed (non-conflict) slide save with the local draft. */
  retrySlide(slideId: string): void {
    const d = this.snapshot.slides[slideId];
    if (!d || d.conflict) return;
    this.mutateSlide(slideId, (copy) => {
      copy.error = null;
    });
    this.publish();
    if ((d.dataDirty && d.valid) || (d.noteDirty && d.noteValid)) this.schedulePump(slideId);
  }

  retryTitle(): void {
    const s = this.snapshot;
    if (s.titleConflict) return;
    this.mutateTitle((copy) => {
      copy.titleError = null;
    });
    this.publish();
    if (s.titleDirty && s.titleValid) this.schedulePump(TITLE_KEY);
  }

  /** Re-bases from a fresh server fetch. Dirty drafts are preserved (a cache
   *  invalidation never destroys local work); clean entities take the server
   *  values. `forceSlideIds` re-bases even dirty slides (explicit conflict
   *  resolution: discard the local copy). Removed slides are dropped and
   *  their pending writes cancelled. */
  syncFromServer(input: {
    title: string;
    titleVersion: number;
    slides: readonly SlideDraftInput[];
    forceSlideIds?: readonly string[];
  }): void {
    const force = new Set(input.forceSlideIds ?? []);
    const prev = this.snapshot;
    const slides: Record<string, SlideDraftState> = {};
    const order: string[] = [];
    for (const server of input.slides) {
      order.push(server.id);
      const existing = prev.slides[server.id];
      const keepLocal =
        existing &&
        !force.has(server.id) &&
        (existing.dataDirty || existing.noteDirty || existing.conflict || existing.error !== null);
      if (keepLocal && existing) {
        slides[server.id] = existing;
        continue;
      }
      if (existing) this.clearTimer(server.id);
      slides[server.id] = {
        id: server.id,
        data: server.data,
        timerSeconds: server.timerSeconds,
        speakerNotes: server.speakerNotes,
        version: server.version,
        dataDirty: false,
        noteDirty: false,
        valid: true,
        noteValid: true,
        saving: false,
        error: null,
        conflict: false,
        status: "saved",
      };
      this.confirmedData.set(server.id, dataJson(server.data, server.timerSeconds));
      this.confirmedNote.set(server.id, normalizeSpeakerNote(server.speakerNotes));
    }
    for (const id of prev.order) {
      if (!order.includes(id)) {
        this.clearTimer(id);
        this.confirmedData.delete(id);
        this.confirmedNote.delete(id);
      }
    }
    const titleDirty = prev.titleDirty && !force.has(TITLE_KEY);
    if (!titleDirty) {
      this.clearTimer(TITLE_KEY);
      this.confirmedTitle = input.title;
    }
    this.snapshot = {
      ...prev,
      title: titleDirty ? prev.title : input.title,
      titleVersion: titleDirty ? prev.titleVersion : input.titleVersion,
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

  /** Drops a slide draft and cancels its delayed writes (after a confirmed
   *  delete). */
  dropSlide(slideId: string): void {
    this.clearTimer(slideId);
    this.confirmedData.delete(slideId);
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
