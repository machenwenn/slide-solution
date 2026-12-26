import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SlideData } from "@slide-solution/shared";
import {
  DeckDraftStore,
  stableStringify,
  type BusinessChange,
  type DeckDraftMutations,
  type SlideDraftInput,
} from "./deck-draft-store";

// Unit tests for the draft controller: controlled clock (fake timers) and
// deferred mutations (manually resolved promises). The "reliability" describe
// block reproduces the false-"saved" and shared-timer defects and verifies
// their fixes.

function contentData(body: string): SlideData {
  return { type: "content", title: "T", body };
}

function timedData(body: string): SlideData {
  return { type: "poll", title: "T", question: body, options: ["A", "B"] };
}

function slide(id: string, body: string, version = 0): SlideDraftInput {
  return {
    id,
    data: contentData(body),
    timerSeconds: null,
    speakerNotes: null,
    version,
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type UpdateSlideResult = { version: number; data: SlideData; timerSeconds: number | null };
type NoteResult = { version: number; speakerNotes: string | null };
type RenameResult = { version: number; title: string };

class FakeMutations implements DeckDraftMutations {
  updateSlideCalls: Array<{ slideId: string; body: string; version: number; timerSeconds: number | null }> = [];
  noteCalls: Array<{ slideId: string; note: string | null; version: number }> = [];
  renameCalls: Array<{ title: string; version: number }> = [];
  nextUpdateSlide: Deferred<UpdateSlideResult> | null = null;
  nextNote: Deferred<NoteResult> | null = null;
  nextRename: Deferred<RenameResult> | null = null;
  autoVersion = 100;
  /** Simulates server-side normalization (e.g. zod trim) when set. */
  normalize: ((data: SlideData) => SlideData) | null = null;

  updateSlide(input: { slideId: string; data: SlideData; timerSeconds: number | null; version: number }) {
    this.updateSlideCalls.push({
      slideId: input.slideId,
      body: (input.data as { body: string }).body,
      version: input.version,
      timerSeconds: input.timerSeconds,
    });
    if (this.nextUpdateSlide) {
      const d = this.nextUpdateSlide;
      this.nextUpdateSlide = null;
      return d.promise;
    }
    const persisted = this.normalize ? this.normalize(input.data) : input.data;
    return Promise.resolve({
      version: this.autoVersion++,
      data: persisted,
      timerSeconds: input.timerSeconds,
    });
  }

  updateSpeakerNote(input: { slideId: string; note: string | null; version: number }) {
    this.noteCalls.push({ slideId: input.slideId, note: input.note, version: input.version });
    if (this.nextNote) {
      const d = this.nextNote;
      this.nextNote = null;
      return d.promise;
    }
    return Promise.resolve({ version: this.autoVersion++, speakerNotes: input.note });
  }

  renameDeck(input: { title: string; version: number }) {
    this.renameCalls.push({ title: input.title, version: input.version });
    if (this.nextRename) {
      const d = this.nextRename;
      this.nextRename = null;
      return d.promise;
    }
    return Promise.resolve({ version: this.autoVersion++, title: input.title });
  }
}

function makeStore(
  mutations: FakeMutations,
  slides = [slide("a", "one"), slide("b", "two")],
  extra: Partial<ConstructorParameters<typeof DeckDraftStore>[0]> = {},
) {
  return new DeckDraftStore({
    deckId: "deck1",
    title: "Deck",
    titleVersion: 0,
    slides,
    mutations,
    debounceMs: 600,
    ...extra,
  });
}

/** Flushes pending microtasks (promise continuations) under fake timers. */
async function flushMicrotasks(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}

describe("DeckDraftStore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes nothing on mount or when the value is unchanged", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSlideData("a", contentData("one"), null, true);
    store.setSpeakerNote("a", "");
    store.setTitle("Deck");
    await vi.advanceTimersByTimeAsync(2000);
    expect(m.updateSlideCalls).toHaveLength(0);
    expect(m.noteCalls).toHaveLength(0);
    expect(m.renameCalls).toHaveLength(0);
    expect(store.getSnapshot().globalStatus).toBe("saved");
  });

  it("debounces writes 600ms after the last keystroke", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSlideData("a", contentData("on"), null, true);
    await vi.advanceTimersByTimeAsync(400);
    store.setSlideData("a", contentData("one!"), null, true);
    await vi.advanceTimersByTimeAsync(400);
    expect(m.updateSlideCalls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(300);
    expect(m.updateSlideCalls).toHaveLength(1);
    expect(m.updateSlideCalls[0]?.body).toBe("one!");
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
  });

  it("never sends an invalid draft and keeps the last valid value confirmed", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSlideData("a", contentData(""), null, false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(m.updateSlideCalls).toHaveLength(0);
    expect(store.getSnapshot().slides.a?.status).toBe("invalid");
    expect(store.getSnapshot().globalStatus).toBe("invalid");
    store.setSlideData("a", contentData("fixed"), null, true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(m.updateSlideCalls).toHaveLength(1);
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
  });

  it("saves a valid note independently of an invalid form", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSlideData("a", contentData(""), null, false);
    store.setSpeakerNote("a", "private note");
    await vi.advanceTimersByTimeAsync(1000);
    expect(m.updateSlideCalls).toHaveLength(0);
    expect(m.noteCalls).toHaveLength(1);
    expect(m.noteCalls[0]?.note).toBe("private note");
    expect(store.getSnapshot().slides.a?.status).toBe("invalid");
  });

  it("treats a whitespace-only note as an erase", async () => {
    const m = new FakeMutations();
    const store = makeStore(m, [{ ...slide("a", "one"), speakerNotes: "old" }]);
    store.setSpeakerNote("a", "   ");
    await vi.advanceTimersByTimeAsync(1000);
    expect(m.noteCalls).toHaveLength(1);
    expect(m.noteCalls[0]?.note).toBeNull();
  });

  it("serializes mutations per slide and coalesces changes made during a request", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const first = deferred<UpdateSlideResult>();
    m.nextUpdateSlide = first;
    store.setSlideData("a", contentData("v1"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    expect(m.updateSlideCalls).toHaveLength(1);
    store.setSlideData("a", contentData("v2"), null, true);
    await vi.advanceTimersByTimeAsync(2000);
    // Serialized: the second write has not started yet.
    expect(m.updateSlideCalls).toHaveLength(1);
    first.resolve({ version: 5, data: contentData("v1"), timerSeconds: null });
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(1000);
    expect(m.updateSlideCalls).toHaveLength(2);
    expect(m.updateSlideCalls[1]?.body).toBe("v2");
    expect(m.updateSlideCalls[1]?.version).toBe(5);
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
    expect(store.getSnapshot().slides.a?.version).toBe(100);
  });

  it("does not let a late acknowledgement clear a newer keystroke", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const first = deferred<UpdateSlideResult>();
    m.nextUpdateSlide = first;
    store.setSlideData("a", contentData("v1"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    store.setSlideData("a", contentData("v2"), null, true);
    first.resolve({ version: 5, data: contentData("v1"), timerSeconds: null });
    await flushMicrotasks();
    expect(store.getSnapshot().slides.a?.dataDirty).toBe(true);
    expect(store.getSnapshot().slides.a?.status).toBe("pending");
  });

  it("surfaces a version conflict without overwriting the local draft", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const failing = deferred<UpdateSlideResult>();
    m.nextUpdateSlide = failing;
    store.setSlideData("a", contentData("local"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    failing.reject(Object.assign(new Error("conflict"), { code: "CONFLICT" }));
    await flushMicrotasks();
    const draft = store.getSnapshot().slides.a;
    expect(draft?.status).toBe("conflict");
    expect(draft?.conflict).toBe(true);
    expect((draft?.data as { body: string }).body).toBe("local");
    expect(store.getSnapshot().globalStatus).toBe("conflict");
    await vi.advanceTimersByTimeAsync(5000);
    expect(m.updateSlideCalls).toHaveLength(1);
  });

  it("keeps the draft on a transient error and saves on retry", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const failing = deferred<UpdateSlideResult>();
    m.nextUpdateSlide = failing;
    store.setSlideData("a", contentData("local"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    failing.reject(new Error("network down"));
    await flushMicrotasks();
    expect(store.getSnapshot().slides.a?.status).toBe("error");
    expect(store.getSnapshot().globalStatus).toBe("error");
    store.retrySlide("a");
    await vi.advanceTimersByTimeAsync(1000);
    expect(m.updateSlideCalls).toHaveLength(2);
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
  });

  it("flushAll reports the first problem slide and blocks on invalid drafts", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSlideData("b", contentData(""), null, false);
    store.setSlideData("a", contentData("new a"), null, true);
    const result = await store.flushAll();
    expect(result.ok).toBe(false);
    expect(result.firstProblemSlideId).toBe("b");
    expect(m.updateSlideCalls).toHaveLength(1);
    expect(m.updateSlideCalls[0]?.slideId).toBe("a");
  });

  it("flushAll succeeds when everything is persisted", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSlideData("a", contentData("new a"), null, true);
    store.setSpeakerNote("b", "note b");
    store.setTitle("New title");
    const result = await store.flushAll();
    expect(result.ok).toBe(true);
    expect(m.updateSlideCalls).toHaveLength(1);
    expect(m.noteCalls).toHaveLength(1);
    expect(m.renameCalls).toHaveLength(1);
    expect(store.getSnapshot().globalStatus).toBe("saved");
    expect(store.getSnapshot().dirty).toBe(false);
  });

  it("never persists an empty title but saves a valid one", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setTitle("");
    await vi.advanceTimersByTimeAsync(2000);
    expect(m.renameCalls).toHaveLength(0);
    expect(store.getSnapshot().titleStatus).toBe("invalid");
    store.setTitle("Valid title");
    await vi.advanceTimersByTimeAsync(1000);
    expect(m.renameCalls).toHaveLength(1);
    expect(m.renameCalls[0]?.title).toBe("Valid title");
    expect(store.getSnapshot().titleStatus).toBe("saved");
  });

  it("preserves dirty drafts across a server sync and rebases clean ones", () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSlideData("a", contentData("local a"), null, true);
    store.syncFromServer({
      title: "Deck",
      titleVersion: 3,
      slides: [slide("a", "server a", 7), slide("b", "server b", 2), slide("c", "new", 0)],
    });
    const s = store.getSnapshot();
    expect((s.slides.a?.data as { body: string }).body).toBe("local a");
    expect(s.slides.a?.dataDirty).toBe(true);
    expect((s.slides.b?.data as { body: string }).body).toBe("server b");
    expect(s.slides.b?.version).toBe(2);
    expect(s.order).toEqual(["a", "b", "c"]);
  });

  it("cancels pending writes of removed slides and keeps dirty ones recoverable", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    // Slide b carries local unsaved work when it disappears server-side.
    store.setSlideData("b", contentData("pending b"), null, true);
    store.syncFromServer({ title: "Deck", titleVersion: 0, slides: [slide("a", "one")] });
    await vi.advanceTimersByTimeAsync(2000);
    // Its pending write is cancelled (the slide is gone server-side)...
    expect(m.updateSlideCalls).toHaveLength(0);
    // ...but the draft is NOT silently dropped: it stays visible, flagged as
    // conflicted, so the content remains recoverable before abandoning.
    const kept = store.getSnapshot().slides.b;
    expect(kept?.conflict).toBe(true);
    expect(kept?.status).toBe("conflict");
    expect((kept?.data as { body: string }).body).toBe("pending b");
    expect(store.getSnapshot().order).toEqual(["a", "b"]);
    // A clean slide that disappears is dropped outright.
    const store2 = makeStore(m);
    store2.syncFromServer({ title: "Deck", titleVersion: 0, slides: [slide("a", "one")] });
    expect(store2.getSnapshot().order).toEqual(["a"]);
    expect(store2.getSnapshot().slides.b).toBeUndefined();
    // An explicit abandon (force) drops the kept dirty slide.
    store.syncFromServer({
      title: "Deck",
      titleVersion: 0,
      slides: [slide("a", "one")],
      forceSlideIds: ["b"],
    });
    expect(store.getSnapshot().order).toEqual(["a"]);
    expect(store.getSnapshot().slides.b).toBeUndefined();
  });

  it("force-rebases a conflicted slide when the local copy is discarded", () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSlideData("a", contentData("local"), null, true);
    store.syncFromServer({
      title: "Deck",
      titleVersion: 0,
      slides: [slide("a", "server", 9)],
      forceSlideIds: ["a"],
    });
    const d = store.getSnapshot().slides.a;
    expect((d?.data as { body: string }).body).toBe("server");
    expect(d?.version).toBe(9);
    expect(d?.dataDirty).toBe(false);
    expect(d?.conflict).toBe(false);
  });

  it("dropSlide cancels delayed writes for a deleted slide", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSlideData("a", contentData("pending"), null, true);
    store.dropSlide("a");
    await vi.advanceTimersByTimeAsync(2000);
    expect(m.updateSlideCalls).toHaveLength(0);
    expect(store.getSnapshot().slides.a).toBeUndefined();
  });

  it("aggregates status with conflicts and errors first", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSlideData("a", contentData(""), null, false);
    expect(store.getSnapshot().globalStatus).toBe("invalid");
    const failing = deferred<UpdateSlideResult>();
    m.nextUpdateSlide = failing;
    store.setSlideData("b", contentData("x"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    failing.reject(new Error("boom"));
    await flushMicrotasks();
    expect(store.getSnapshot().globalStatus).toBe("error");
  });
});

describe("DeckDraftStore reliability", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("restoring the original note never claims saved while the newer note is persisted", async () => {
    const m = new FakeMutations();
    const store = makeStore(m, [{ ...slide("a", "one"), speakerNotes: "A" }]);
    const flight = deferred<NoteResult>();
    m.nextNote = flight;
    store.setSpeakerNote("a", "B");
    await vi.advanceTimersByTimeAsync(600);
    expect(m.noteCalls).toHaveLength(1);
    // Restore the original note while the newer request is in flight.
    store.setSpeakerNote("a", "A");
    flight.resolve({ version: 7, speakerNotes: "B" });
    await flushMicrotasks();
    // The newer note is persisted and the original is on screen: the entity must read as unsaved.
    expect(store.getSnapshot().slides.a?.noteDirty).toBe(true);
    expect(store.getSnapshot().slides.a?.status).not.toBe("saved");
    // flushAll performs the compensating write of the original note.
    const result = await store.flushAll();
    expect(result.ok).toBe(true);
    expect(m.noteCalls).toHaveLength(2);
    expect(m.noteCalls[1]?.note).toBe("A");
    expect(store.getSnapshot().slides.a?.speakerNotes).toBe("A");
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
  });

  it("restoring the original title applies the same saved-status guarantee", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const flight = deferred<RenameResult>();
    m.nextRename = flight;
    store.setTitle("Title B");
    await vi.advanceTimersByTimeAsync(600);
    store.setTitle("Deck");
    flight.resolve({ version: 7, title: "Title B" });
    await flushMicrotasks();
    expect(store.getSnapshot().titleDirty).toBe(true);
    expect(store.getSnapshot().titleStatus).not.toBe("saved");
    const result = await store.flushAll();
    expect(result.ok).toBe(true);
    expect(m.renameCalls).toHaveLength(2);
    expect(m.renameCalls[1]?.title).toBe("Deck");
    expect(store.getSnapshot().title).toBe("Deck");
    expect(store.getSnapshot().titleStatus).toBe("saved");
  });

  it("restoring the original content applies the same saved-status guarantee", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const flight = deferred<UpdateSlideResult>();
    m.nextUpdateSlide = flight;
    store.setSlideData("a", contentData("B"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    store.setSlideData("a", contentData("one"), null, true);
    flight.resolve({ version: 7, data: contentData("B"), timerSeconds: null });
    await flushMicrotasks();
    expect(store.getSnapshot().slides.a?.dataDirty).toBe(true);
    expect(store.getSnapshot().slides.a?.status).not.toBe("saved");
    const result = await store.flushAll();
    expect(result.ok).toBe(true);
    expect(m.updateSlideCalls).toHaveLength(2);
    expect(m.updateSlideCalls[1]?.body).toBe("one");
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
  });

  it("a follow-up write carries the latest state rather than the stale acknowledged state", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const flight = deferred<UpdateSlideResult>();
    m.nextUpdateSlide = flight;
    store.setSlideData("a", contentData("B"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    store.setSlideData("a", contentData("C"), null, true);
    flight.resolve({ version: 7, data: contentData("B"), timerSeconds: null });
    await flushMicrotasks();
    expect((store.getSnapshot().slides.a?.data as { body: string }).body).toBe("C");
    expect(store.getSnapshot().slides.a?.dataDirty).toBe(true);
    const result = await store.flushAll();
    expect(result.ok).toBe(true);
    expect(m.updateSlideCalls).toHaveLength(2);
    expect(m.updateSlideCalls[1]?.body).toBe("C");
    expect(m.updateSlideCalls[1]?.version).toBe(7);
  });

  it("restoring the original value before the debounce writes nothing", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSlideData("a", contentData("B"), null, true);
    await vi.advanceTimersByTimeAsync(300);
    store.setSlideData("a", contentData("one"), null, true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(m.updateSlideCalls).toHaveLength(0);
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
  });

  it("shared timer: an unchanged content emission does not cancel a pending note write", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSpeakerNote("a", "note B");
    await vi.advanceTimersByTimeAsync(300);
    // Re-emit the unchanged content (same structure, new object identity).
    store.setSlideData("a", contentData("one"), null, true);
    await vi.advanceTimersByTimeAsync(400);
    expect(m.noteCalls).toHaveLength(1);
    expect(m.noteCalls[0]?.note).toBe("note B");
    expect(m.updateSlideCalls).toHaveLength(0);
  });

  it("shared timer, inverse: an unchanged note emission does not cancel a pending content write", async () => {
    const m = new FakeMutations();
    const store = makeStore(m, [{ ...slide("a", "one"), speakerNotes: "N" }]);
    store.setSlideData("a", contentData("two"), null, true);
    await vi.advanceTimersByTimeAsync(300);
    store.setSpeakerNote("a", "N");
    await vi.advanceTimersByTimeAsync(400);
    expect(m.updateSlideCalls).toHaveLength(1);
    expect(m.updateSlideCalls[0]?.body).toBe("two");
    expect(m.noteCalls).toHaveLength(0);
  });

  it("an identical re-emission neither cancels nor postpones the scheduled write", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSpeakerNote("a", "B");
    await vi.advanceTimersByTimeAsync(300);
    store.setSpeakerNote("a", "B");
    await vi.advanceTimersByTimeAsync(300);
    // Fires at 600ms from the first change, not 900ms from the re-emission.
    expect(m.noteCalls).toHaveLength(1);
  });

  it("an invalid channel never blocks the other valid one, in both orders", async () => {
    const m1 = new FakeMutations();
    const s1 = makeStore(m1);
    s1.setSlideData("a", contentData(""), null, false);
    s1.setSpeakerNote("a", "note");
    await vi.advanceTimersByTimeAsync(1000);
    expect(m1.noteCalls).toHaveLength(1);
    expect(m1.updateSlideCalls).toHaveLength(0);

    const m2 = new FakeMutations();
    const s2 = makeStore(m2);
    s2.setSpeakerNote("a", "note");
    s2.setSlideData("a", contentData(""), null, false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(m2.noteCalls).toHaveLength(1);
    expect(m2.updateSlideCalls).toHaveLength(0);
  });

  it("flushAll drains valid work that appeared while waiting", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const flight = deferred<UpdateSlideResult>();
    m.nextUpdateSlide = flight;
    store.setSlideData("a", contentData("new-a"), null, true);
    const flushing = store.flushAll();
    await flushMicrotasks();
    expect(m.updateSlideCalls).toHaveLength(1);
    // Type on another slide while the first slide's request is in flight.
    store.setSlideData("b", contentData("new-b"), null, true);
    flight.resolve({ version: 5, data: contentData("new-a"), timerSeconds: null });
    const result = await flushing;
    expect(result.ok).toBe(true);
    expect(m.updateSlideCalls).toHaveLength(2);
    expect(m.updateSlideCalls[1]?.slideId).toBe("b");
    expect(m.updateSlideCalls[1]?.body).toBe("new-b");
  });

  it("flushAll stops cleanly on error and names the entity", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const failing = deferred<UpdateSlideResult>();
    m.nextUpdateSlide = failing;
    store.setSlideData("a", contentData("x"), null, true);
    const flushing = store.flushAll();
    await flushMicrotasks();
    failing.reject(new Error("network down"));
    const result = await flushing;
    expect(result.ok).toBe(false);
    expect(result.firstProblemSlideId).toBe("a");
  });

  it("indeterminate loss after server commit preserves the newer intent and resends it (note)", async () => {
    // The reproduced defect: the original note is confirmed and a newer note
    // is sent. The author restores the original DURING the send, the server
    // validates the newer note but the response is lost. The old code replaced
    // the original with the newer note and declared saved. Now the re-read
    // attributes the newer note to our send and resends the wanted original.
    const m = new FakeMutations();
    const reload = deferred<{
      title: string;
      titleVersion: number;
      slides: readonly SlideDraftInput[];
    }>();
    const refetch = vi.fn(() => reload.promise);
    const store = makeStore(m, [{ ...slide("a", "one"), speakerNotes: "A" }], { refetch });
    const events: BusinessChange[] = [];
    store.onBusinessChange((c) => events.push(c));
    const flight = deferred<NoteResult>();
    m.nextNote = flight;
    store.setSpeakerNote("a", "B");
    await vi.advanceTimersByTimeAsync(600);
    // Restore the confirmed original while the newer request is in flight: a NEWER intent
    // even though the local dirty computation reads false.
    store.setSpeakerNote("a", "A");
    flight.reject(new Error("response lost"));
    await flushMicrotasks(10);
    // No false "saved" while the outcome is unknown; the draft keeps the original note.
    expect(store.getSnapshot().slides.a?.status).toBe("error");
    expect(store.getSnapshot().slides.a?.speakerNotes).toBe("A");
    expect(refetch).toHaveBeenCalledTimes(1);
    // The re-read shows the newer note at version+1: attributable to our send.
    // The store resends the wanted original with the fresh version (compensating write).
    reload.resolve({
      title: "Deck",
      titleVersion: 0,
      slides: [{ ...slide("a", "one", 1), speakerNotes: "B" }],
    });
    await flushMicrotasks(10);
    await vi.advanceTimersByTimeAsync(600);
    await flushMicrotasks(10);
    // Screen: original note. Base: the compensating write carried it with the fresh version.
    expect(store.getSnapshot().slides.a?.speakerNotes).toBe("A");
    const lastNote = m.noteCalls[m.noteCalls.length - 1];
    expect(lastNote?.note).toBe("A");
    expect(lastNote?.version).toBe(1);
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
    // History: the reconciliation emitted no business change — only the two
    // user inputs (newer note then original) were emitted.
    expect(events.map((e) => e.kind)).toEqual(["note", "note"]);
    // flushAll now succeeds: screen, base and flush agree on the original note.
    expect((await store.flushAll()).ok).toBe(true);
  });

  it("indeterminate loss before server commit confirms the wanted value without resend (content)", async () => {
    const m = new FakeMutations();
    const reload = deferred<{
      title: string;
      titleVersion: number;
      slides: readonly SlideDraftInput[];
    }>();
    const refetch = vi.fn(() => reload.promise);
    const store = makeStore(m, undefined, { refetch });
    const flight = deferred<UpdateSlideResult>();
    m.nextUpdateSlide = flight;
    store.setSlideData("a", contentData("two"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    // Restore the original content during the send; the response is lost but the
    // server never applied the newer content (re-read shows the original, version unchanged).
    store.setSlideData("a", contentData("one"), null, true);
    flight.reject(new Error("response lost"));
    await flushMicrotasks(10);
    // While the outcome is unknown: error visible, draft kept, launch blocked.
    expect(store.getSnapshot().slides.a?.status).toBe("error");
    expect((await store.flushAll()).ok).toBe(false);
    reload.resolve({
      title: "Deck",
      titleVersion: 0,
      slides: [slide("a", "one", 0)],
    });
    await flushMicrotasks(10);
    // Server === wanted: confirmed, no compensating resend needed.
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(m.updateSlideCalls).toHaveLength(1);
    expect((store.getSnapshot().slides.a?.data as { body: string }).body).toBe("one");
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
    expect((await store.flushAll()).ok).toBe(true);
  });

  it("indeterminate loss after commit resends the wanted title (title channel)", async () => {
    const m = new FakeMutations();
    const reload = deferred<{
      title: string;
      titleVersion: number;
      slides: readonly SlideDraftInput[];
    }>();
    const refetch = vi.fn(() => reload.promise);
    const store = makeStore(m, undefined, { refetch });
    const flight = deferred<RenameResult>();
    m.nextRename = flight;
    store.setTitle("B title");
    await vi.advanceTimersByTimeAsync(600);
    store.setTitle("Deck");
    flight.reject(new Error("response lost"));
    await flushMicrotasks(10);
    expect(store.getSnapshot().titleStatus).toBe("error");
    expect(store.getSnapshot().title).toBe("Deck");
    reload.resolve({
      title: "B title",
      titleVersion: 1,
      slides: [slide("a", "one", 0), slide("b", "two", 0)],
    });
    await flushMicrotasks(10);
    await vi.advanceTimersByTimeAsync(600);
    await flushMicrotasks(10);
    const lastRename = m.renameCalls[m.renameCalls.length - 1];
    expect(lastRename?.title).toBe("Deck");
    expect(lastRename?.version).toBe(1);
    expect(store.getSnapshot().title).toBe("Deck");
    expect(store.getSnapshot().titleStatus).toBe("saved");
  });

  it("indeterminate loss after commit resends the wanted duration (timer channel)", async () => {
    const m = new FakeMutations();
    const initial = { ...slide("a", "one"), data: timedData("one") };
    const refetch = vi.fn(() =>
      Promise.resolve({
        title: "Deck",
        titleVersion: 0,
        slides: [{ ...initial, timerSeconds: 30, version: 1 }],
      }),
    );
    const store = makeStore(m, [initial], { refetch });
    const flight = deferred<UpdateSlideResult>();
    m.nextUpdateSlide = flight;
    store.setSlideData("a", timedData("one"), 30, true);
    await vi.advanceTimersByTimeAsync(600);
    // Back to the original duration during the send.
    store.setSlideData("a", timedData("one"), null, true);
    flight.reject(new Error("response lost"));
    await flushMicrotasks(10);
    await flushMicrotasks(10);
    await vi.advanceTimersByTimeAsync(600);
    await flushMicrotasks(10);
    const last = m.updateSlideCalls[m.updateSlideCalls.length - 1];
    expect(last?.timerSeconds).toBeNull();
    expect(last?.version).toBe(1);
    expect(store.getSnapshot().slides.a?.timerSeconds).toBeNull();
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
  });

  it("keeps the intent and the error while the re-read is unavailable, and Retry re-verifies", async () => {
    const m = new FakeMutations();
    let failRead = true;
    const refetch = vi.fn(() =>
      failRead
        ? Promise.reject(new Error("network down"))
        : Promise.resolve({
            title: "Deck",
            titleVersion: 0,
            slides: [{ ...slide("a", "one", 1), speakerNotes: "B" }],
          }),
    );
    const store = makeStore(m, [{ ...slide("a", "one"), speakerNotes: "A" }], { refetch });
    const flight = deferred<NoteResult>();
    m.nextNote = flight;
    store.setSpeakerNote("a", "B");
    await vi.advanceTimersByTimeAsync(600);
    store.setSpeakerNote("a", "A");
    flight.reject(new Error("response lost"));
    await flushMicrotasks(10);
    // Re-read unavailable: intent kept, error visible, no false saved, launch blocked.
    expect(store.getSnapshot().slides.a?.speakerNotes).toBe("A");
    expect(store.getSnapshot().slides.a?.status).toBe("error");
    expect((await store.flushAll()).ok).toBe(false);
    // Retry with the network back: a REAL verification, then the compensating resend.
    failRead = false;
    store.retrySlide("a");
    await flushMicrotasks(10);
    await vi.advanceTimersByTimeAsync(600);
    await flushMicrotasks(10);
    const lastNote = m.noteCalls[m.noteCalls.length - 1];
    expect(lastNote?.note).toBe("A");
    expect(store.getSnapshot().slides.a?.speakerNotes).toBe("A");
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
    expect((await store.flushAll()).ok).toBe(true);
  });

  it("flags a conflict and keeps the wanted value on a concurrent change C", async () => {
    const m = new FakeMutations();
    const refetch = vi.fn(() =>
      Promise.resolve({
        title: "Deck",
        titleVersion: 0,
        slides: [slide("a", "C-from-another-tab", 5)],
      }),
    );
    const store = makeStore(m, undefined, { refetch });
    const flight = deferred<UpdateSlideResult>();
    m.nextUpdateSlide = flight;
    store.setSlideData("a", contentData("B"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    store.setSlideData("a", contentData("one"), null, true);
    flight.reject(new Error("response lost"));
    await flushMicrotasks(10);
    await flushMicrotasks(10);
    // Neither wanted, nor sent, nor last confirmed: attribution impossible.
    expect(store.getSnapshot().slides.a?.conflict).toBe(true);
    expect((store.getSnapshot().slides.a?.data as { body: string }).body).toBe("one");
    expect(m.updateSlideCalls).toHaveLength(1);
    expect((await store.flushAll()).ok).toBe(false);
  });

  it("indeterminate failure with local unsaved work re-verifies and resends the work", async () => {
    const m = new FakeMutations();
    const refetch = vi.fn(() =>
      Promise.resolve({
        title: "Deck",
        titleVersion: 0,
        slides: [slide("a", "one", 0)],
      }),
    );
    const store = makeStore(m, undefined, { refetch });
    const flight = deferred<UpdateSlideResult>();
    m.nextUpdateSlide = flight;
    store.setSlideData("a", contentData("local"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    flight.reject(new Error("response lost"));
    await flushMicrotasks(10);
    // The re-read shows the last confirmed value at an unchanged version:
    // our send did not land, so the local work is resent with the fresh version.
    expect(refetch).toHaveBeenCalledTimes(1);
    await flushMicrotasks(10);
    await vi.advanceTimersByTimeAsync(600);
    await flushMicrotasks(10);
    expect((store.getSnapshot().slides.a?.data as { body: string }).body).toBe("local");
    const last = m.updateSlideCalls[m.updateSlideCalls.length - 1];
    expect(last?.body).toBe("local");
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
  });

  it("adopts the canonical persisted value without a write loop when the server normalizes", async () => {
    const m = new FakeMutations();
    m.normalize = (data) =>
      ({ ...data, body: (data as { body: string }).body.trim() }) as SlideData;
    const store = makeStore(m);
    store.setSlideData("a", contentData("  padded  "), null, true);
    await vi.advanceTimersByTimeAsync(600);
    await flushMicrotasks();
    expect(m.updateSlideCalls).toHaveLength(1);
    // No automatic re-send loop despite the normalization gap.
    await vi.advanceTimersByTimeAsync(5000);
    expect(m.updateSlideCalls).toHaveLength(1);
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
    expect((store.getSnapshot().slides.a?.data as { body: string }).body).toBe("padded");
  });

  it("compares data structurally, independent of key order, respectful of array order", () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    // Same structure, different key order: no dirt, no write.
    store.setSlideData("a", { body: "one", title: "T", type: "content" }, null, true);
    expect(store.getSnapshot().slides.a?.dataDirty).toBe(false);
    expect(store.getSnapshot().globalStatus).toBe("saved");
    // Array order is significant.
    const quiz = (options: string[]) =>
      ({
        type: "pickanswer",
        title: "",
        question: "Q",
        options,
        correctIndex: 0,
        correctIndexes: [0],
      }) as SlideData;
    const store2 = makeStore(m, [
      { id: "a", data: quiz(["A", "B"]), timerSeconds: null, speakerNotes: null, version: 0 },
    ]);
    store2.setSlideData("a", quiz(["B", "A"]), null, true);
    expect(store2.getSnapshot().slides.a?.dataDirty).toBe(true);
  });

  it("stableStringify sorts object keys but keeps array order", () => {
    expect(stableStringify({ b: 1, a: [2, 3] })).toBe(stableStringify({ a: [2, 3], b: 1 }));
    expect(stableStringify({ a: [2, 3] })).not.toBe(stableStringify({ a: [3, 2] }));
  });
});

describe("DeckDraftStore React lifecycle and forms", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("survives the StrictMode install/cleanup/reinstall cycle and saves exactly once", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const listener = vi.fn();
    store.subscribe(listener);
    // StrictMode effect cycle: setup, simulated cleanup, setup again. The
    // re-attach happens synchronously, before the deferred disposal fires.
    store.attach();
    store.detach();
    store.attach();
    store.setSpeakerNote("a", "hello");
    await vi.advanceTimersByTimeAsync(2000);
    expect(m.noteCalls).toHaveLength(1);
    expect(m.noteCalls[0]?.note).toBe("hello");
    expect(listener).toHaveBeenCalled();
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
    // Definitive cleanup (real unmount): the deferred disposal fires and
    // releases subscriptions and delays for good.
    store.detach();
    await vi.advanceTimersByTimeAsync(0);
    store.setSpeakerNote("a", "after dispose");
    await vi.advanceTimersByTimeAsync(2000);
    expect(m.noteCalls).toHaveLength(1);
  });

  it("ignores a late mutation response after the definitive disposal", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const pending = deferred<NoteResult>();
    m.nextNote = pending;
    store.attach();
    store.setSpeakerNote("a", "hello");
    await vi.advanceTimersByTimeAsync(600);
    expect(m.noteCalls).toHaveLength(1);
    // Real unmount while the request is in flight.
    store.detach();
    await vi.advanceTimersByTimeAsync(0);
    pending.resolve({ version: 7, speakerNotes: "hello" });
    await flushMicrotasks();
    const draft = store.getSnapshot().slides.a;
    expect(draft?.version).toBe(0);
    expect(draft?.noteDirty).toBe(true);
    expect(draft?.speakerNotes).toBe("hello");
  });

  it("keeps an emptied duration invalid, recoverable and never transforms it to zero", async () => {
    const m = new FakeMutations();
    const store = makeStore(m, [
      { id: "a", data: timedData("one"), timerSeconds: 30, speakerNotes: null, version: 0 },
    ]);
    // The user clears the duration field: raw text stays empty.
    store.setSlideData("a", timedData("one"), null, false, "");
    const draft = store.getSnapshot().slides.a;
    expect(draft?.timerText).toBe("");
    expect(draft?.timerSeconds).toBeNull();
    expect(draft?.status).toBe("invalid");
    // Invalid work is never sent, even after the debounce window.
    await vi.advanceTimersByTimeAsync(2000);
    expect(m.updateSlideCalls).toHaveLength(0);
    // The empty text survives (slide navigation re-reads the draft).
    expect(store.getSnapshot().slides.a?.timerText).toBe("");
    // Retyping the confirmed value cleans the entity without any write.
    store.setSlideData("a", timedData("one"), 30, true, "30");
    expect(store.getSnapshot().slides.a?.dataDirty).toBe(false);
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
    await vi.advanceTimersByTimeAsync(2000);
    expect(m.updateSlideCalls).toHaveLength(0);
  });

  it("derives timed defaults while legacy content durations stay hidden and unchanged on open", async () => {
    const m = new FakeMutations();
    const store = makeStore(m, [
      { id: "a", data: timedData("one"), timerSeconds: null, speakerNotes: null, version: 0 },
      {
        id: "b",
        data: { type: "spinner", title: "Wheel" },
        timerSeconds: null,
        speakerNotes: null,
        version: 0,
      },
      { id: "c", data: contentData("legacy"), timerSeconds: 45, speakerNotes: null, version: 0 },
    ]);
    expect(store.getSnapshot().slides.a?.timerText).toBe("10");
    expect(store.getSnapshot().slides.b?.timerText).toBe("");
    expect(store.getSnapshot().slides.c?.timerText).toBe("");
    await vi.advanceTimersByTimeAsync(600);
    expect(m.updateSlideCalls).toHaveLength(0);
    store.setSlideData("a", timedData("renamed"), 10, true, "10");
    await vi.advanceTimersByTimeAsync(600);
    expect(m.updateSlideCalls).toHaveLength(1);
    expect(m.updateSlideCalls[0]?.timerSeconds).toBe(10);
  });

  it("normalizes a legacy content duration on the next business edit", async () => {
    const m = new FakeMutations();
    const store = makeStore(m, [
      { id: "a", data: contentData("one"), timerSeconds: 45, speakerNotes: null, version: 0 },
    ]);
    await vi.advanceTimersByTimeAsync(600);
    expect(m.updateSlideCalls).toHaveLength(0);
    store.setSlideData("a", contentData("edited"), 45, true, "45");
    expect(store.getSnapshot().slides.a?.timerSeconds).toBeNull();
    expect(store.getSnapshot().slides.a?.timerText).toBe("");
    await vi.advanceTimersByTimeAsync(600);
    expect(m.updateSlideCalls).toHaveLength(1);
    expect(m.updateSlideCalls[0]?.timerSeconds).toBeNull();
  });

  it("produces zero writes when re-emitting unchanged values in any key order", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    // Opening and navigating re-emits the same business values; two identical
    // objects with differently ordered keys must compare equal.
    store.setSlideData("a", { body: "one", title: "T", type: "content" }, null, true);
    store.setSlideData("b", { title: "T", type: "content", body: "two" }, null, true);
    store.setSpeakerNote("a", "");
    store.setSpeakerNote("b", "");
    store.setTitle("Deck");
    await vi.advanceTimersByTimeAsync(2000);
    expect(m.updateSlideCalls).toHaveLength(0);
    expect(m.noteCalls).toHaveLength(0);
    expect(m.renameCalls).toHaveLength(0);
    expect(store.getSnapshot().slides.a?.version).toBe(0);
    expect(store.getSnapshot().slides.b?.version).toBe(0);
    expect(store.getSnapshot().globalStatus).toBe("saved");
  });

  it("applies an explicit conflict reload to data, note and legacy duration immediately", () => {
    const m = new FakeMutations();
    const store = makeStore(m, [
      {
        id: "a",
        data: contentData("local"),
        timerSeconds: 30,
        speakerNotes: "local note",
        version: 3,
      },
    ]);
    store.setSlideData("a", contentData("local edit"), 30, true, "30");
    store.setSpeakerNote("a", "local note edit");
    // Explicit "reload the server version" on the conflicted slide.
    store.syncFromServer({
      title: "Deck",
      titleVersion: 0,
      slides: [
        {
          id: "a",
          data: contentData("server"),
          timerSeconds: 45,
          speakerNotes: "server note",
          version: 9,
        },
      ],
      forceSlideIds: ["a"],
    });
    const draft = store.getSnapshot().slides.a;
    expect(draft?.data).toEqual(contentData("server"));
    expect(draft?.timerSeconds).toBe(45);
    expect(draft?.timerText).toBe("");
    expect(draft?.speakerNotes).toBe("server note");
    expect(draft?.version).toBe(9);
    expect(draft?.dataDirty).toBe(false);
    expect(draft?.noteDirty).toBe(false);
    expect(draft?.status).toBe("saved");
  });
});

describe("DeckDraftStore cross-tab consistency", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ignores a late server read of a lower version (slide and title)", () => {
    const m = new FakeMutations();
    const store = makeStore(m, [slide("a", "one", 5)]);
    // A fetch that started before another write landed resolves late with an
    // older version: it must not roll the entity back.
    store.syncFromServer({
      title: "Deck",
      titleVersion: 0,
      slides: [slide("a", "stale", 3)],
    });
    const d = store.getSnapshot().slides.a;
    expect(d?.version).toBe(5);
    expect(d?.data).toEqual(contentData("one"));
    // A fresh read of a HIGHER version still re-bases a clean entity.
    store.syncFromServer({
      title: "Deck",
      titleVersion: 0,
      slides: [slide("a", "fresh", 8)],
    });
    expect(store.getSnapshot().slides.a?.version).toBe(8);
    expect(store.getSnapshot().slides.a?.data).toEqual(contentData("fresh"));
    // Same guard for the deck title.
    const store2 = makeStore(m);
    store2.syncFromServer({
      title: "Newer",
      titleVersion: 7,
      slides: [slide("a", "one", 0), slide("b", "two", 0)],
    });
    store2.syncFromServer({
      title: "Stale",
      titleVersion: 4,
      slides: [slide("a", "one", 0), slide("b", "two", 0)],
    });
    expect(store2.getSnapshot().title).toBe("Newer");
    expect(store2.getSnapshot().titleVersion).toBe(7);
    expect(store2.getSnapshot().titleDirty).toBe(false);
  });
});

describe("DeckDraftStore business-change emissions", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("emits slide changes with before/after snapshots and changed fields", () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const events: BusinessChange[] = [];
    store.onBusinessChange((change) => events.push(change));
    store.setSlideData("a", { type: "content", title: "T", body: "one!" }, null, true);
    expect(events).toHaveLength(1);
    const event = events[0];
    expect(event?.kind).toBe("slide");
    if (event?.kind !== "slide") return;
    expect(event.slideId).toBe("a");
    expect((event.before.data as { body: string }).body).toBe("one");
    expect((event.after.data as { body: string }).body).toBe("one!");
    expect(event.changedFields).toEqual(["body"]);
  });

  it("does not emit for unchanged values, acknowledgements or server syncs", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const events: BusinessChange[] = [];
    store.onBusinessChange((change) => events.push(change));
    // Unchanged re-emission: no event.
    store.setSlideData("a", contentData("one"), null, true);
    store.setSpeakerNote("a", "");
    store.setTitle("Deck");
    expect(events).toHaveLength(0);
    // A real change, then its acknowledgement: exactly one event.
    store.setSlideData("a", contentData("two"), null, true);
    expect(events).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(events).toHaveLength(1);
    // A server sync (re-base) emits nothing.
    store.syncFromServer({
      title: "Deck",
      titleVersion: 0,
      slides: [slide("a", "two", 100), slide("b", "two", 0)],
    });
    expect(events).toHaveLength(1);
  });

  it("emits note and title changes with validity flags", () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const events: BusinessChange[] = [];
    store.onBusinessChange((change) => events.push(change));
    store.setSpeakerNote("a", "hello", true);
    store.setTitle("");
    expect(events).toHaveLength(2);
    const note = events[0];
    const title = events[1];
    expect(note?.kind).toBe("note");
    expect(title?.kind).toBe("title");
    if (title?.kind === "title") {
      expect(title.before).toBe("Deck");
      expect(title.after).toBe("");
      expect(title.afterValid).toBe(false);
    }
  });

  it("unsubscribes cleanly", () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const events: BusinessChange[] = [];
    const unsubscribe = store.onBusinessChange((change) => events.push(change));
    unsubscribe();
    store.setTitle("New title");
    expect(events).toHaveLength(0);
  });
});

describe("logical field grouping", () => {
  it("reports each changed array item as its own logical field", () => {
    const pick = (options: string[]): SlideData => ({
      type: "pickanswer",
      title: "",
      question: "Q",
      options,
      correctIndex: 0,
      correctIndexes: [0],
    });
    const m = new FakeMutations();
    const store = makeStore(m, [
      { id: "a", data: pick(["A", "B"]), timerSeconds: null, speakerNotes: null, version: 0 },
    ]);
    const events: BusinessChange[] = [];
    store.onBusinessChange((c) => events.push(c));
    store.setSlideData("a", pick(["A2", "B"]), null, true);
    store.setSlideData("a", pick(["A2", "B2"]), null, true);
    const slideEvents = events.filter((e) => e.kind === "slide");
    expect(slideEvents).toHaveLength(2);
    const first = slideEvents[0];
    const second = slideEvents[1];
    if (first?.kind === "slide") expect(first.changedFields).toEqual(["options[0]"]);
    if (second?.kind === "slide") expect(second.changedFields).toEqual(["options[1]"]);
  });
});

describe("getDocument V1 contract projection", () => {
  it("projects the current drafts into a validated document", () => {
    const m = new FakeMutations();
    const store = makeStore(m, [
      { ...slide("a", "one"), imageId: "media-1", speakerNotes: "note" },
      slide("b", "two"),
    ]);
    const doc = store.getDocument();
    expect(doc).not.toBeNull();
    expect(doc?.schemaVersion).toBe(1);
    expect(doc?.id).toBe("deck1");
    expect(doc?.slideOrder).toEqual(["a", "b"]);
    expect(doc?.slides.a?.imageId).toBe("media-1");
    expect(doc?.slides.a?.speakerNotes).toBe("note");
    // Technical versions are NOT part of the document.
    expect(JSON.stringify(doc)).not.toContain("titleVersion");
  });

  it("reflects effective edits immediately (single business source)", () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSlideData("a", contentData("edited"), null, true);
    const doc = store.getDocument();
    expect((doc?.slides.a?.data as { body: string }).body).toBe("edited");
  });

  it("returns null while a value is invalid (raw input stays in the draft)", () => {
    const m = new FakeMutations();
    const store = makeStore(m, [{ ...slide("a", "one"), data: timedData("one") }]);
    // An emptied duration is invalid raw input: the draft keeps it, the
    // validated document is unavailable and the launch stays blocked.
    store.setSlideData("a", timedData("one"), null, false, "");
    expect(store.getSnapshot().slides.a?.valid).toBe(false);
    expect(store.getDocument()).toBeNull();
    // Correcting the value makes the document available again.
    store.setSlideData("a", timedData("one"), 30, true, "30");
    expect(store.getDocument()).not.toBeNull();
  });

  it("returns null while the title is invalid", () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setTitle("");
    expect(store.getDocument()).toBeNull();
  });

  it("tracks the last valid representation while a draft is invalid", () => {
    const m = new FakeMutations();
    const store = makeStore(m, [{ ...slide("a", "one"), data: timedData("one") }]);
    // A valid edit becomes the last valid representation.
    store.setSlideData("a", timedData("valid edit"), 30, true, "30");
    let draft = store.getSnapshot().slides.a;
    expect(draft?.lastValidData).toEqual(timedData("valid edit"));
    expect(draft?.lastValidTimerSeconds).toBe(30);
    // A momentarily invalid draft does NOT replace it.
    store.setSlideData("a", timedData("valid edit"), null, false, "");
    draft = store.getSnapshot().slides.a;
    expect(draft?.valid).toBe(false);
    expect(draft?.lastValidData).toEqual(timedData("valid edit"));
    expect(draft?.lastValidTimerSeconds).toBe(30);
    expect(draft?.lastValidTimerText).toBe("30");
    // A valid note is tracked independently of an invalid data channel.
    store.setSpeakerNote("a", "note v1", true);
    store.setSpeakerNote("a", "x".repeat(5000), false);
    draft = store.getSnapshot().slides.a;
    expect(draft?.noteValid).toBe(false);
    expect(draft?.lastValidSpeakerNotes).toBe("note v1");
  });

  it("restoreLocalDraft re-applies a recovered draft silently", () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const emitted: string[] = [];
    const business: unknown[] = [];
    store.subscribe(() => emitted.push("change"));
    store.onBusinessChange((c) => business.push(c));
    store.setSlideData("a", contentData("valid"), 30, true, "30");
    emitted.length = 0;
    business.length = 0;
    // The recovered raw draft comes back visible, invalid and correctable.
    store.restoreLocalDraft("a", {
      data: contentData("raw invalid text"),
      timerSeconds: null,
      timerText: "",
      valid: false,
      speakerNotes: "raw note",
      noteValid: true,
    });
    const draft = store.getSnapshot().slides.a;
    expect(draft?.data).toEqual(contentData("raw invalid text"));
    expect(draft?.timerText).toBe("");
    expect(draft?.valid).toBe(false);
    expect(draft?.speakerNotes).toBe("raw note");
    expect(draft?.dataDirty).toBe(true);
    // Silent: exactly one publication, no business change (no history entry,
    // no redo invalidation).
    expect(emitted).toHaveLength(1);
    expect(business).toHaveLength(0);
    // The last valid representation is untouched by the recovery.
    expect(draft?.lastValidData).toEqual(contentData("valid"));
  });

  it("preserves the media reference through a server sync", () => {
    const m = new FakeMutations();
    const store = makeStore(m, [{ ...slide("a", "one"), imageId: "media-1" }]);
    store.syncFromServer({
      title: "Deck",
      titleVersion: 1,
      slides: [{ ...slide("a", "one", 1), imageId: "media-1" }],
    });
    expect(store.getDocument()?.slides.a?.imageId).toBe("media-1");
  });
});
