import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SlideData } from "@slide-solution/shared";
import {
  DeckDraftStore,
  type DeckDraftMutations,
  type SlideDraftInput,
} from "./deck-draft-store";

// Unit tests for the draft controller (spec §7/§10): controlled clock (fake
// timers) and deferred mutations (manually resolved promises).

function contentData(body: string): SlideData {
  return { type: "content", title: "T", body };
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

class FakeMutations implements DeckDraftMutations {
  updateSlideCalls: Array<{ slideId: string; body: string; version: number }> = [];
  noteCalls: Array<{ slideId: string; note: string | null; version: number }> = [];
  renameCalls: Array<{ title: string; version: number }> = [];
  nextUpdateSlide: Deferred<{ version: number }> | null = null;
  nextNote: Deferred<{ version: number }> | null = null;
  nextRename: Deferred<{ version: number }> | null = null;
  autoVersion = 100;

  updateSlide(input: { slideId: string; data: SlideData; version: number }) {
    this.updateSlideCalls.push({
      slideId: input.slideId,
      body: (input.data as { body: string }).body,
      version: input.version,
    });
    if (this.nextUpdateSlide) {
      const d = this.nextUpdateSlide;
      this.nextUpdateSlide = null;
      return d.promise;
    }
    return Promise.resolve({ version: this.autoVersion++ });
  }

  updateSpeakerNote(input: { slideId: string; note: string | null; version: number }) {
    this.noteCalls.push({ slideId: input.slideId, note: input.note, version: input.version });
    if (this.nextNote) {
      const d = this.nextNote;
      this.nextNote = null;
      return d.promise;
    }
    return Promise.resolve({ version: this.autoVersion++ });
  }

  renameDeck(input: { title: string; version: number }) {
    this.renameCalls.push({ title: input.title, version: input.version });
    if (this.nextRename) {
      const d = this.nextRename;
      this.nextRename = null;
      return d.promise;
    }
    return Promise.resolve({ version: this.autoVersion++ });
  }
}

function makeStore(mutations: FakeMutations, slides = [slide("a", "one"), slide("b", "two")]) {
  return new DeckDraftStore({
    deckId: "deck1",
    title: "Deck",
    titleVersion: 0,
    slides,
    mutations,
    debounceMs: 600,
  });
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
    // Correcting the value saves it.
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
    // The form is still invalid locally.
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
    const first = deferred<{ version: number }>();
    m.nextUpdateSlide = first;
    store.setSlideData("a", contentData("v1"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    expect(m.updateSlideCalls).toHaveLength(1);
    // Type more while the first request is in flight.
    store.setSlideData("a", contentData("v2"), null, true);
    await vi.advanceTimersByTimeAsync(2000);
    // Serialized: the second write has not started yet.
    expect(m.updateSlideCalls).toHaveLength(1);
    first.resolve({ version: 5 });
    await vi.advanceTimersByTimeAsync(0);
    // The follow-up send carries the latest state with the acknowledged version.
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
    const first = deferred<{ version: number }>();
    m.nextUpdateSlide = first;
    store.setSlideData("a", contentData("v1"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    store.setSlideData("a", contentData("v2"), null, true);
    first.resolve({ version: 5 });
    await vi.advanceTimersByTimeAsync(0);
    // v1 was acknowledged but v2 is still unsaved: status stays pending.
    expect(store.getSnapshot().slides.a?.dataDirty).toBe(true);
    expect(store.getSnapshot().slides.a?.status).toBe("pending");
  });

  it("surfaces a version conflict without overwriting the local draft", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const failing = deferred<{ version: number }>();
    m.nextUpdateSlide = failing;
    store.setSlideData("a", contentData("local"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    failing.reject(Object.assign(new Error("conflict"), { code: "CONFLICT" }));
    await vi.advanceTimersByTimeAsync(0);
    const draft = store.getSnapshot().slides.a;
    expect(draft?.status).toBe("conflict");
    expect(draft?.conflict).toBe(true);
    expect((draft?.data as { body: string }).body).toBe("local");
    expect(store.getSnapshot().globalStatus).toBe("conflict");
    // No blind automatic retry.
    await vi.advanceTimersByTimeAsync(5000);
    expect(m.updateSlideCalls).toHaveLength(1);
  });

  it("keeps the draft on a transient error and saves on retry", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    const failing = deferred<{ version: number }>();
    m.nextUpdateSlide = failing;
    store.setSlideData("a", contentData("local"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    failing.reject(new Error("network down"));
    await vi.advanceTimersByTimeAsync(0);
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
    // The valid change on a was still flushed.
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
    // Dirty draft on a preserved, clean b rebased, new c added.
    expect((s.slides.a?.data as { body: string }).body).toBe("local a");
    expect(s.slides.a?.dataDirty).toBe(true);
    expect((s.slides.b?.data as { body: string }).body).toBe("server b");
    expect(s.slides.b?.version).toBe(2);
    expect(s.order).toEqual(["a", "b", "c"]);
  });

  it("drops removed slides and cancels their pending writes on sync", async () => {
    const m = new FakeMutations();
    const store = makeStore(m);
    store.setSlideData("b", contentData("pending b"), null, true);
    store.syncFromServer({ title: "Deck", titleVersion: 0, slides: [slide("a", "one")] });
    await vi.advanceTimersByTimeAsync(2000);
    expect(m.updateSlideCalls).toHaveLength(0);
    expect(store.getSnapshot().order).toEqual(["a"]);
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
    const failing = deferred<{ version: number }>();
    m.nextUpdateSlide = failing;
    store.setSlideData("b", contentData("x"), null, true);
    await vi.advanceTimersByTimeAsync(600);
    failing.reject(new Error("boom"));
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getSnapshot().globalStatus).toBe("error");
  });
});
