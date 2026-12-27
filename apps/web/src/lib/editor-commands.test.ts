import { describe, expect, it } from "vitest";

import {
  CommandHistory,
  createStoreApplier,
  type CommandApplier,
  type CommandEntry,
} from "./editor-commands";
import {
  DeckDraftStore,
  TITLE_KEY,
  type BusinessChange,
  type SlideBusinessSnapshot,
  type SlideDraftInput,
} from "./deck-draft-store";

// Unit tests for the local undo/redo command layer: pure
// TypeScript, fake applier, injectable clock. The DeckDraftStore integration
// tests at the bottom verify that replays restore business values through
// the store's normal input path without restoring technical versions.

function snap(body: string, timerText = "30"): SlideBusinessSnapshot {
  return {
    data: { type: "content", title: "T", body },
    timerSeconds: 30,
    timerText,
    valid: true,
  };
}

function titleChange(before: string, after: string): BusinessChange {
  return { kind: "title", before, after, beforeValid: true, afterValid: true };
}

function noteChange(slideId: string, before: string | null, after: string | null): BusinessChange {
  return { kind: "note", slideId, before, after, beforeValid: true, afterValid: true };
}

function slideChange(
  slideId: string,
  beforeBody: string,
  afterBody: string,
  changedFields: string[] = ["body"],
): BusinessChange {
  return {
    kind: "slide",
    slideId,
    before: snap(beforeBody),
    after: snap(afterBody),
    changedFields,
  };
}

class FakeApplier implements CommandApplier {
  titles: string[] = [];
  notes: Array<{ slideId: string; note: string | null }> = [];
  slides: Array<{ slideId: string; body: string }> = [];
  /** Optional hook fired inside applyTitle (used to test the replay guard). */
  onApplyTitle: (() => void) | null = null;

  applyTitle(title: string): void {
    this.titles.push(title);
    this.onApplyTitle?.();
  }
  applyNote(slideId: string, note: string | null): void {
    this.notes.push({ slideId, note });
  }
  applySlide(slideId: string, snapshot: SlideBusinessSnapshot): void {
    this.slides.push({ slideId, body: (snapshot.data as { body: string }).body });
  }
}

function makeHistory(options: { limit?: number; groupMs?: number } = {}) {
  let now = 0;
  const applier = new FakeApplier();
  const history = new CommandHistory(applier, {
    now: () => now,
    groupMs: options.groupMs ?? 750,
    limit: options.limit,
  });
  return {
    applier,
    history,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("CommandHistory", () => {
  it("records an entry and undoes/redoes it through the applier", async () => {
    const { applier, history } = makeHistory();
    history.handle(titleChange("Deck", "Renamed"));
    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);
    expect(history.undoLabelKey).toBe("editor.action_rename");
    await history.undo();
    expect(applier.titles).toEqual(["Deck"]);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(true);
    await history.redo();
    expect(applier.titles).toEqual(["Deck", "Renamed"]);
  });

  it("notifies selection listeners around successful undo and redo replays", async () => {
    const { history } = makeHistory();
    const notices: string[] = [];
    history.setReplayListener((notice) => notices.push(`${notice.direction}:${notice.phase}`));
    history.handle(titleChange("Deck", "Renamed"));
    await history.undo();
    await history.redo();
    expect(notices).toEqual(["undo:before", "undo:after", "redo:before", "redo:after"]);
  });

  it("keeps at most 100 actions (oldest dropped)", () => {
    const { history } = makeHistory({ limit: 100 });
    for (let i = 0; i < 150; i++) {
      history.closeGroup();
      history.handle(titleChange(`t${i}`, `t${i + 1}`));
    }
    expect(history.undoDepth).toBe(100);
  });

  it("clears the redo stack on a new effective change", async () => {
    const { history } = makeHistory();
    history.handle(titleChange("a", "b"));
    await history.undo();
    expect(history.canRedo).toBe(true);
    history.handle(titleChange("b", "c"));
    expect(history.canRedo).toBe(false);
  });

  it("groups successive keystrokes of the same field within 750ms into one entry", async () => {
    const { applier, history, advance } = makeHistory();
    history.handle(slideChange("a", "", "h"));
    advance(300);
    history.handle(slideChange("a", "h", "he"));
    advance(300);
    history.handle(slideChange("a", "he", "hel"));
    expect(history.undoDepth).toBe(1);
    await history.undo();
    // The whole group undoes to the ORIGINAL value in one action.
    expect(applier.slides).toEqual([{ slideId: "a", body: "" }]);
  });

  it("starts a new entry after the 750ms window", () => {
    const { history, advance } = makeHistory();
    history.handle(slideChange("a", "", "h"));
    advance(800);
    history.handle(slideChange("a", "h", "he"));
    expect(history.undoDepth).toBe(2);
  });

  it("closes the group on field change, slide change and explicit close", () => {
    const { history } = makeHistory();
    history.handle(slideChange("a", "", "h", ["body"]));
    // Different field on the same slide: new entry.
    history.handle(slideChange("a", "h", "h2", ["timer"]));
    expect(history.undoDepth).toBe(2);
    // Different slide: new entry.
    history.handle(slideChange("b", "", "x", ["body"]));
    expect(history.undoDepth).toBe(3);
    // Explicit close (paste, structural command, selection change).
    history.closeGroup();
    history.handle(slideChange("b", "x", "xy", ["body"]));
    expect(history.undoDepth).toBe(4);
  });

  it("drops a group whose net effect is a no-op (typed back to the original)", () => {
    const { history } = makeHistory();
    history.handle(slideChange("a", "", "h"));
    history.handle(slideChange("a", "h", ""));
    expect(history.undoDepth).toBe(0);
    expect(history.canUndo).toBe(false);
  });

  it("counts a suspended composition as one action regardless of duration", async () => {
    const { applier, history, advance } = makeHistory();
    history.suspend();
    history.handle(slideChange("a", "", "你"));
    advance(5000);
    history.handle(slideChange("a", "你", "你好"));
    advance(5000);
    history.handle(slideChange("a", "你好", "你好世界"));
    history.resume();
    expect(history.undoDepth).toBe(1);
    await history.undo();
    expect(applier.slides).toEqual([{ slideId: "a", body: "" }]);
    // After resume, the next keystroke starts a new group.
    history.handle(slideChange("a", "", "n"));
    expect(history.undoDepth).toBe(1);
  });

  it("never re-records a command during its own replay", async () => {
    const { applier, history } = makeHistory();
    history.handle(titleChange("a", "b"));
    // Simulate the store emitting the replayed change back into the history.
    applier.onApplyTitle = () => history.handle(titleChange("b", "a"));
    await history.undo();
    expect(history.undoDepth).toBe(0);
    expect(history.redoDepth).toBe(1);
  });

  it("suspends commands targeting an entity blocked by the guard", async () => {
    const { history } = makeHistory();
    history.handle(slideChange("a", "", "h"));
    history.handle(noteChange("b", null, "note"));
    history.setGuard((entry) => entry.entityId !== "b");
    // Top entry targets b: blocked.
    expect(history.canUndo).toBe(false);
    expect(await history.undo()).toBeNull();
    // Invalidate b: the a entry becomes reachable again.
    history.invalidateEntity("b");
    expect(history.canUndo).toBe(true);
    expect((await history.undo())?.entityId).toBe("a");
  });

  it("invalidates a remap chain on both stacks", async () => {
    const { history, advance } = makeHistory();
    // An unrelated command that must survive the invalidation.
    history.handle(noteChange("z", null, "keep"));
    advance(1000);
    history.handle(slideChange("a", "", "one"));
    advance(1000);
    history.handle(slideChange("a", "one", "two"));
    // Undo once: the latest command moves to the redo stack.
    await history.undo();
    expect(history.undoDepth).toBe(2);
    expect(history.redoDepth).toBe(1);
    // Two restorations in a row build a three-identity remap chain.
    history.remapEntity("a", "b");
    history.remapEntity("b", "c");
    expect(history.resolveEntity("a")).toBe("c");
    // A conflict on the latest identity invalidates commands originally
    // targeting every earlier identity on BOTH stacks; the unrelated command survives.
    history.invalidateEntity("c");
    expect(history.undoDepth).toBe(1);
    expect(history.redoDepth).toBe(0);
    expect((await history.undo())?.entityId).toBe("z");
  });

  it("invalidates a group entry when ANY member conflicts, on both stacks", async () => {
    const { history, advance } = makeHistory();
    // A group entry touches two identities (quiz + automatic leaderboard).
    history.handle(slideChange("quiz", "", "q"));
    advance(1000);
    history.record({
      entityId: "quiz",
      entityIds: ["quiz", "lb"],
      groupKey: "add:quiz",
      labelKey: "editor.action_add_slide",
      afterValue: "quiz",
      undo: () => {},
      redo: () => {},
      merge: () => null,
    });
    expect(history.undoDepth).toBe(2);
    // Undo once: the group entry moves to the redo stack.
    await history.undo();
    expect(history.redoDepth).toBe(1);
    // A conflict on the LEADERBOARD member (not the entry's primary entity)
    // invalidates the whole group entry on both stacks.
    history.invalidateEntity("lb");
    expect(history.undoDepth).toBe(1);
    expect(history.redoDepth).toBe(0);
  });

  it("lets the guard decide per direction: restores run while the slide is absent", async () => {
    const { history } = makeHistory();
    let present = false;
    // Provider-style guard (deck-draft-context): a restore re-creates the
    // slide, so it must be allowed while the slide is absent; a delete needs
    // it present.
    history.setGuard((entry, direction) => {
      if (entry.labelKey === "editor.action_delete_slide") {
        return direction === "undo" ? !present : present;
      }
      if (entry.labelKey === "editor.action_add_slide") {
        return direction === "undo" ? present : !present;
      }
      return present;
    });
    const structural = (labelKey: CommandEntry["labelKey"]): CommandEntry => ({
      entityId: "s1",
      groupKey: `${labelKey}:s1`,
      labelKey,
      afterValue: null,
      undo: () => {},
      redo: () => {},
      merge: () => null,
    });

    // Delete entry, slide absent: undo (restore) allowed.
    history.record(structural("editor.action_delete_slide"));
    expect(history.canUndo).toBe(true);
    await history.undo();
    // Redo (delete again) needs the slide back.
    expect(history.canRedo).toBe(false);
    present = true;
    expect(history.canRedo).toBe(true);
    await history.redo();
    // Back on the undo stack, the slide is gone again: restore allowed.
    present = false;
    expect(history.canUndo).toBe(true);

    // Add entry, slide present: undo (delete) allowed, redo (restore) blocked.
    history.clear();
    present = true;
    history.record(structural("editor.action_add_slide"));
    expect(history.canUndo).toBe(true);
    await history.undo();
    expect(history.canRedo).toBe(false);
    present = false;
    expect(history.canRedo).toBe(true);
  });

  it("invalidates the entries of an explicitly reloaded entity on both stacks", async () => {
    const { history } = makeHistory();
    history.handle(titleChange("a", "b"));
    history.closeGroup();
    history.handle(slideChange("a", "", "h"));
    await history.undo();
    await history.undo();
    expect(history.redoDepth).toBe(2);
    history.invalidateEntity(TITLE_KEY);
    expect(history.redoDepth).toBe(1);
    expect((await history.redo())?.entityId).toBe("a");
  });

  it("does not resurrect an old action in Redo when typing happens during an async replay", async () => {
    const { history } = makeHistory();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const structural: CommandEntry = {
      entityId: "s1",
      groupKey: "move:s1",
      labelKey: "editor.action_move_slide",
      afterValue: 1,
      undo: () => gate,
      redo: () => {},
      merge: () => null,
    };
    history.record(structural);
    const undoPromise = history.undo();
    // Typing during the replay: a new effective change is recorded and
    // clears the redo stack.
    history.handle(titleChange("a", "b"));
    release();
    await undoPromise;
    // The finished replay must NOT push the old action back into Redo.
    expect(history.redoDepth).toBe(0);
    expect(history.undoDepth).toBe(1);
  });

  it("refuses a second undo while a replay is in flight (no double step)", async () => {
    const { history } = makeHistory();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    history.record({
      entityId: "s1",
      groupKey: "move:s1",
      labelKey: "editor.action_move_slide",
      afterValue: 1,
      undo: () => gate,
      redo: () => {},
      merge: () => null,
    });
    const first = history.undo();
    expect(history.busy).toBe(true);
    expect(await history.undo()).toBeNull();
    release();
    await first;
    expect(history.busy).toBe(false);
  });

  it("a failed replay re-pushes the entry and announces the problem", async () => {
    const errors: CommandEntry[] = [];
    const history = new CommandHistory(new FakeApplier(), {
      onReplayError: (e) => errors.push(e),
    });
    history.record({
      entityId: "s1",
      groupKey: "restore:s1",
      labelKey: "editor.action_delete_slide",
      afterValue: null,
      undo: () => Promise.reject(new Error("restore refused")),
      redo: () => {},
      merge: () => null,
    });
    expect(await history.undo()).toBeNull();
    expect(errors).toHaveLength(1);
    // The command stays available for a retry: no loss, no duplicate.
    expect(history.undoDepth).toBe(1);
    expect(history.redoDepth).toBe(0);
  });

  it("waitForIdle resolves only after in-flight replays finish", async () => {
    const { history } = makeHistory();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    history.record({
      entityId: "s1",
      groupKey: "move:s1",
      labelKey: "editor.action_move_slide",
      afterValue: 1,
      undo: () => gate,
      redo: () => {},
      merge: () => null,
    });
    const undoPromise = history.undo();
    let idle = false;
    const idlePromise = history.waitForIdle().then(() => {
      idle = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(idle).toBe(false);
    release();
    await idlePromise;
    await undoPromise;
    expect(idle).toBe(true);
  });

  it("groups per logical field: two options of a quiz are two entries", () => {
    const { history } = makeHistory();
    history.handle(slideChange("a", "", "h", ["options[0]"]));
    history.handle(slideChange("a", "h", "h2", ["options[1]"]));
    expect(history.undoDepth).toBe(2);
    // Same field twice within the window still folds into one entry.
    history.handle(slideChange("a", "h2", "h3", ["options[1]"]));
    expect(history.undoDepth).toBe(2);
  });

  it("exposes label keys for tooltips", async () => {
    const { history } = makeHistory();
    history.handle(noteChange("a", null, "n"));
    expect(history.undoLabelKey).toBe("editor.action_edit_note");
    await history.undo();
    expect(history.redoLabelKey).toBe("editor.action_edit_note");
  });
});

describe("CommandHistory × DeckDraftStore integration", () => {
  function makeStore() {
    const slides: SlideDraftInput[] = [
      {
        id: "a",
        data: { type: "content", title: "T", body: "original" },
        timerSeconds: 30,
        speakerNotes: null,
        version: 0,
      },
    ];
    const calls: Array<{ slideId: string; body: string }> = [];
    const store = new DeckDraftStore({
      deckId: "deck1",
      title: "Deck",
      titleVersion: 0,
      slides,
      debounceMs: 600,
      mutations: {
        updateSlide: (input) => {
          calls.push({ slideId: input.slideId, body: (input.data as { body: string }).body });
          return Promise.resolve({
            version: 100,
            data: input.data,
            timerSeconds: input.timerSeconds,
          });
        },
        updateSpeakerNote: (input) =>
          Promise.resolve({ version: 100, speakerNotes: input.note }),
        renameDeck: (input) => Promise.resolve({ version: 100, title: input.title }),
      },
    });
    return { store, calls };
  }

  it("undo restores business values through the store without restoring versions", async () => {
    const { store, calls } = makeStore();
    let now = 0;
    const history = new CommandHistory(createStoreApplier(store), { now: () => now });
    store.onBusinessChange((change) => history.handle(change));

    // Type and let the debounced save persist it (confirmed version advances).
    store.setSlideData("a", { type: "content", title: "T", body: "original plus" }, 30, true, "30");
    now += 1000;
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(calls.at(-1)?.body).toBe("original plus");
    const savedVersion = store.getSnapshot().slides.a?.version;
    expect(savedVersion).toBe(100);

    // Type more (not yet saved), then undo: the draft returns to the last
    // CONFIRMED business value — clean, and the technical version is the
    // current one (100), never the pre-typing one (0).
    store.setSlideData("a", { type: "content", title: "T", body: "original plus more" }, 30, true, "30");
    now += 100;
    history.closeGroup();
    await history.undo();
    const draft = store.getSnapshot().slides.a;
    expect((draft?.data as { body: string }).body).toBe("original plus");
    expect(draft?.dataDirty).toBe(false);
    expect(draft?.version).toBe(savedVersion);
    expect(history.canRedo).toBe(true);

    // Redo re-applies the typed value through the same path: dirty, and the
    // normal debounced save persists it with a NEW version.
    await history.redo();
    expect((store.getSnapshot().slides.a?.data as { body: string }).body).toBe("original plus more");
    expect(store.getSnapshot().slides.a?.dataDirty).toBe(true);
    now += 1000;
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(calls.at(-1)?.body).toBe("original plus more");
  });

  it("Ctrl+Z during a lost send keeps the intent and adds no history entry", async () => {
    const slides: SlideDraftInput[] = [
      {
        id: "a",
        data: { type: "content", title: "T", body: "original" },
        timerSeconds: 30,
        speakerNotes: null,
        version: 0,
      },
    ];
    const calls: Array<{ body: string; version: number }> = [];
    const flight: { reject: (e: unknown) => void } = { reject: () => {} };
    const store = new DeckDraftStore({
      deckId: "deck1",
      title: "Deck",
      titleVersion: 0,
      slides,
      debounceMs: 600,
      // The re-read shows our send landed: "typed" at version 1.
      refetch: () =>
        Promise.resolve({
          title: "Deck",
          titleVersion: 0,
          slides: [
            {
              id: "a",
              data: { type: "content", title: "T", body: "typed" },
              timerSeconds: null,
              speakerNotes: null,
              version: 1,
            },
          ],
        }),
      mutations: {
        updateSlide: (input) => {
          calls.push({
            body: (input.data as { body: string }).body,
            version: input.version,
          });
          if (calls.length === 1) {
            return new Promise((_, reject) => {
              flight.reject = reject;
            });
          }
          return Promise.resolve({
            version: 100,
            data: input.data,
            timerSeconds: input.timerSeconds,
          });
        },
        updateSpeakerNote: (input) =>
          Promise.resolve({ version: 100, speakerNotes: input.note }),
        renameDeck: (input) => Promise.resolve({ version: 100, title: input.title }),
      },
    });
    const now = 0;
    const history = new CommandHistory(createStoreApplier(store), { now: () => now });
    store.onBusinessChange((change) => history.handle(change));

    // Edit the slide: one history entry; the debounced save goes out and hangs.
    store.setSlideData("a", { type: "content", title: "T", body: "typed" }, 30, true, "30");
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(calls).toHaveLength(1);
    expect(history.undoDepth).toBe(1);

    // Ctrl+Z while the send is in flight: the draft returns to "original".
    await history.undo();
    expect((store.getSnapshot().slides.a?.data as { body: string }).body).toBe("original");
    expect(history.undoDepth).toBe(0);
    expect(history.redoDepth).toBe(1);

    // The response is lost; the re-read attributes our send (version 1) and
    // the store resends the wanted "original" with the fresh version.
    flight.reject(new Error("response lost"));
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(calls.at(-1)?.body).toBe("original");
    expect(calls.at(-1)?.version).toBe(1);
    expect((store.getSnapshot().slides.a?.data as { body: string }).body).toBe("original");
    expect(store.getSnapshot().slides.a?.status).toBe("saved");
    // The reconciliation added NO history entry: the stacks are exactly as
    // the undo left them.
    expect(history.undoDepth).toBe(0);
    expect(history.redoDepth).toBe(1);
  });

  it("groups real keystrokes into one entry and ignores server acknowledgements", async () => {
    const { store } = makeStore();
    let now = 0;
    const history = new CommandHistory(createStoreApplier(store), { now: () => now });
    store.onBusinessChange((change) => history.handle(change));

    store.setSlideData("a", { type: "content", title: "T", body: "o" }, 30, true, "30");
    now += 100;
    store.setSlideData("a", { type: "content", title: "T", body: "or" }, 30, true, "30");
    now += 100;
    store.setSlideData("a", { type: "content", title: "T", body: "orig" }, 30, true, "30");
    expect(history.undoDepth).toBe(1);

    // The debounced save fires and its acknowledgement must not create an
    // entry nor disturb the group.
    now += 1000;
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(history.undoDepth).toBe(1);
    expect(history.canUndo).toBe(true);
  });
});

describe("CommandHistory structural commands", () => {
  /** Fake structural applier simulating server identities: restores create a
   *  new id, moves/deletes target the resolved id. */
  class FakeStructuralApplier extends FakeApplier {
    moves: Array<{ slideId: string; toIndex: number }> = [];
    deletes: string[] = [];
    restores: Array<{ position: number; body: string }> = [];
    failNextRestore = false;
    private nextId = 1;

    applyMove(slideId: string, toIndex: number): Promise<void> {
      this.moves.push({ slideId, toIndex });
      return Promise.resolve();
    }
    applyDelete(slideId: string): Promise<void> {
      this.deletes.push(slideId);
      return Promise.resolve();
    }
    applyRestore(snapshot: { position: number; data: unknown }): Promise<string> {
      if (this.failNextRestore) {
        this.failNextRestore = false;
        return Promise.reject(new Error("restore rejected"));
      }
      this.restores.push({
        position: snapshot.position,
        body: (snapshot.data as { body: string }).body,
      });
      return Promise.resolve(`server-${this.nextId++}`);
    }
  }

  function makeStructural() {
    const now = 0;
    const applier = new FakeStructuralApplier();
    const history = new CommandHistory(applier, { now: () => now });
    return { applier, history };
  }

  function moveEntry(
    history: CommandHistory,
    slideId: string,
    fromIndex: number,
    toIndex: number,
  ): CommandEntry {
    return {
      entityId: slideId,
      groupKey: `move:${slideId}`,
      labelKey: "editor.action_move_slide",
      afterValue: toIndex,
      undo: () => applierApplyMove(history, slideId, fromIndex),
      redo: () => applierApplyMove(history, slideId, toIndex),
      merge: () => null,
    };
  }
  // The applier is reached through the history's extended applier in the app;
  // tests call the fake directly with the resolved id.
  let currentApplier: FakeStructuralApplier | null = null;
  function applierApplyMove(history: CommandHistory, slideId: string, toIndex: number) {
    return currentApplier?.applyMove(history.resolveEntity(slideId), toIndex);
  }

  it("undoes and redoes a move through the resolved identity", async () => {
    const { applier, history } = makeStructural();
    currentApplier = applier;
    history.record(moveEntry(history, "s1", 0, 2));
    expect(history.undoDepth).toBe(1);
    await history.undo();
    expect(applier.moves).toEqual([{ slideId: "s1", toIndex: 0 }]);
    await history.redo();
    expect(applier.moves).toEqual([
      { slideId: "s1", toIndex: 0 },
      { slideId: "s1", toIndex: 2 },
    ]);
  });

  it("restores a deleted slide with a new identity and remaps prior commands", async () => {
    const { applier, history } = makeStructural();
    currentApplier = applier;
    // A prior content command targets the slide.
    history.handle(slideChange("s1", "", "edited"));
    history.closeGroup();
    // The delete command captures the full content.
    const snapshot = { position: 1, data: { type: "content", title: "T", body: "edited" } };
    history.record({
      entityId: "s1",
      groupKey: "delete:s1",
      labelKey: "editor.action_delete_slide",
      afterValue: null,
      undo: async () => {
        const newId = await applier.applyRestore(snapshot);
        history.remapEntity("s1", newId);
      },
      redo: () => applier.applyDelete(history.resolveEntity("s1")),
      merge: () => null,
    });
    expect(history.undoDepth).toBe(2);
    // Undo the delete: restored with a new server identity.
    await history.undo();
    expect(applier.restores).toEqual([{ position: 1, body: "edited" }]);
    expect(history.resolveEntity("s1")).toBe("server-1");
    // The PRIOR content command now resolves to the new identity.
    await history.undo();
    expect(applier.slides).toEqual([{ slideId: "server-1", body: "" }]);
    // Redo the content command, then redo the delete: targets the new id.
    await history.redo();
    await history.redo();
    expect(applier.deletes).toEqual(["server-1"]);
  });

  it("keeps the command available when a restoration is rejected, without duplicates", async () => {
    const { applier, history } = makeStructural();
    currentApplier = applier;
    history.record({
      entityId: "s1",
      groupKey: "delete:s1",
      labelKey: "editor.action_delete_slide",
      afterValue: null,
      undo: async () => {
        const newId = await applier.applyRestore({ position: 0, data: { body: "x" } });
        history.remapEntity("s1", newId);
      },
      redo: () => applier.applyDelete(history.resolveEntity("s1")),
      merge: () => null,
    });
    applier.failNextRestore = true;
    // The failed undo keeps the command on the undo stack.
    expect(await history.undo()).toBeNull();
    expect(history.undoDepth).toBe(1);
    expect(history.canRedo).toBe(false);
    // The retry succeeds exactly once.
    await history.undo();
    expect(applier.restores).toHaveLength(1);
    expect(history.redoDepth).toBe(1);
    expect(history.undoDepth).toBe(0);
  });

  it("disables incompatible actions while an async replay is in flight", async () => {
    const { applier, history } = makeStructural();
    currentApplier = applier;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    history.record({
      entityId: "s1",
      groupKey: "move:s1",
      labelKey: "editor.action_move_slide",
      afterValue: 1,
      undo: () => gate,
      redo: () => Promise.resolve(),
      merge: () => null,
    });
    const pending = history.undo();
    expect(history.busy).toBe(true);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
    release();
    await pending;
    expect(history.busy).toBe(false);
    expect(history.canRedo).toBe(true);
  });

  it("determining scenario: edit, move, delete, undo x3, redo x3", async () => {
    const { applier, history } = makeStructural();
    currentApplier = applier;
    // 1. Modify the slide (content command via a store emission).
    history.handle(slideChange("s1", "original", "edited"));
    history.closeGroup();
    // 2. Move it.
    history.record(moveEntry(history, "s1", 0, 2));
    // 3. Delete it.
    const snapshot = { position: 2, data: { type: "content", title: "T", body: "edited" } };
    history.record({
      entityId: "s1",
      groupKey: "delete:s1",
      labelKey: "editor.action_delete_slide",
      afterValue: null,
      undo: async () => {
        const newId = await applier.applyRestore(snapshot);
        history.remapEntity("s1", newId);
      },
      redo: () => applier.applyDelete(history.resolveEntity("s1")),
      merge: () => null,
    });
    expect(history.undoDepth).toBe(3);

    // Undo x3: delete restored (new id), move undone, edit undone.
    await history.undo();
    expect(applier.restores).toEqual([{ position: 2, body: "edited" }]);
    const restoredId = history.resolveEntity("s1");
    await history.undo();
    expect(applier.moves.at(-1)).toEqual({ slideId: restoredId, toIndex: 0 });
    await history.undo();
    expect(applier.slides.at(-1)).toEqual({ slideId: restoredId, body: "original" });
    expect(history.undoDepth).toBe(0);
    expect(history.redoDepth).toBe(3);

    // Redo x3: edit re-applied, move re-applied, delete re-applied — all
    // targeting the restored identity.
    await history.redo();
    expect(applier.slides.at(-1)).toEqual({ slideId: restoredId, body: "edited" });
    await history.redo();
    expect(applier.moves.at(-1)).toEqual({ slideId: restoredId, toIndex: 2 });
    await history.redo();
    expect(applier.deletes).toEqual([restoredId]);
    expect(history.undoDepth).toBe(3);
    expect(history.redoDepth).toBe(0);
  });
});
