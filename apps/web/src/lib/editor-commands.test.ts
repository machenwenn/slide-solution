import { describe, expect, it } from "vitest";

import {
  CommandHistory,
  createStoreApplier,
  type CommandApplier,
} from "./editor-commands";
import {
  DeckDraftStore,
  TITLE_KEY,
  type BusinessChange,
  type SlideBusinessSnapshot,
  type SlideDraftInput,
} from "./deck-draft-store";

// Unit tests for the local undo/redo command layer (spec commit 5): pure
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
  it("records an entry and undoes/redoes it through the applier", () => {
    const { applier, history } = makeHistory();
    history.handle(titleChange("Deck", "Renamed"));
    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);
    expect(history.undoLabelKey).toBe("editor.action_rename");
    history.undo();
    expect(applier.titles).toEqual(["Deck"]);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(true);
    history.redo();
    expect(applier.titles).toEqual(["Deck", "Renamed"]);
  });

  it("keeps at most 100 actions (oldest dropped)", () => {
    const { history } = makeHistory({ limit: 100 });
    for (let i = 0; i < 150; i++) {
      history.closeGroup();
      history.handle(titleChange(`t${i}`, `t${i + 1}`));
    }
    expect(history.undoDepth).toBe(100);
  });

  it("clears the redo stack on a new effective change", () => {
    const { history } = makeHistory();
    history.handle(titleChange("a", "b"));
    history.undo();
    expect(history.canRedo).toBe(true);
    history.handle(titleChange("b", "c"));
    expect(history.canRedo).toBe(false);
  });

  it("groups successive keystrokes of the same field within 750ms into one entry", () => {
    const { applier, history, advance } = makeHistory();
    history.handle(slideChange("a", "", "h"));
    advance(300);
    history.handle(slideChange("a", "h", "he"));
    advance(300);
    history.handle(slideChange("a", "he", "hel"));
    expect(history.undoDepth).toBe(1);
    history.undo();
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

  it("counts a suspended composition as one action regardless of duration", () => {
    const { applier, history, advance } = makeHistory();
    history.suspend();
    history.handle(slideChange("a", "", "你"));
    advance(5000);
    history.handle(slideChange("a", "你", "你好"));
    advance(5000);
    history.handle(slideChange("a", "你好", "你好世界"));
    history.resume();
    expect(history.undoDepth).toBe(1);
    history.undo();
    expect(applier.slides).toEqual([{ slideId: "a", body: "" }]);
    // After resume, the next keystroke starts a new group.
    history.handle(slideChange("a", "", "n"));
    expect(history.undoDepth).toBe(1);
  });

  it("never re-records a command during its own replay", () => {
    const { applier, history } = makeHistory();
    history.handle(titleChange("a", "b"));
    // Simulate the store emitting the replayed change back into the history.
    applier.onApplyTitle = () => history.handle(titleChange("b", "a"));
    history.undo();
    expect(history.undoDepth).toBe(0);
    expect(history.redoDepth).toBe(1);
  });

  it("suspends commands targeting an entity blocked by the guard", () => {
    const { history } = makeHistory();
    history.handle(slideChange("a", "", "h"));
    history.handle(noteChange("b", null, "note"));
    history.setGuard((entry) => entry.entityId !== "b");
    // Top entry targets b: blocked.
    expect(history.canUndo).toBe(false);
    expect(history.undo()).toBeNull();
    // Invalidate b: the a entry becomes reachable again.
    history.invalidateEntity("b");
    expect(history.canUndo).toBe(true);
    expect(history.undo()?.entityId).toBe("a");
  });

  it("invalidates the entries of an explicitly reloaded entity on both stacks", () => {
    const { history } = makeHistory();
    history.handle(titleChange("a", "b"));
    history.closeGroup();
    history.handle(slideChange("a", "", "h"));
    history.undo();
    history.undo();
    expect(history.redoDepth).toBe(2);
    history.invalidateEntity(TITLE_KEY);
    expect(history.redoDepth).toBe(1);
    expect(history.redo()?.entityId).toBe("a");
  });

  it("exposes label keys for tooltips", () => {
    const { history } = makeHistory();
    history.handle(noteChange("a", null, "n"));
    expect(history.undoLabelKey).toBe("editor.action_edit_note");
    history.undo();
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
    history.undo();
    const draft = store.getSnapshot().slides.a;
    expect((draft?.data as { body: string }).body).toBe("original plus");
    expect(draft?.dataDirty).toBe(false);
    expect(draft?.version).toBe(savedVersion);
    expect(history.canRedo).toBe(true);

    // Redo re-applies the typed value through the same path: dirty, and the
    // normal debounced save persists it with a NEW version.
    history.redo();
    expect((store.getSnapshot().slides.a?.data as { body: string }).body).toBe("original plus more");
    expect(store.getSnapshot().slides.a?.dataDirty).toBe(true);
    now += 1000;
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(calls.at(-1)?.body).toBe("original plus more");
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
