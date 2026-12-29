import { describe, expect, it } from "vitest";
import type { SlideData } from "@slide-solution/shared";
import {
  channelKey,
  channelValue,
  channelConfirmed,
  channelServerValue,
} from "./draft-channel-state";
import {
  TITLE_KEY,
  type DeckDraftServerState,
  type DeckDraftSnapshot,
  type SlideDraftState,
} from "./deck-draft-helpers";

function makeSlideState(overrides: Partial<SlideDraftState> = {}): SlideDraftState {
  return {
    id: "slide-1",
    data: { type: "content", title: "Hello" } as SlideData,
    timerSeconds: null,
    timerText: "",
    speakerNotes: "note text",
    imageId: null,
    version: 3,
    dataDirty: false,
    noteDirty: false,
    valid: true,
    noteValid: true,
    lastValidData: { type: "content", title: "Hello" } as SlideData,
    lastValidTimerSeconds: null,
    lastValidTimerText: "",
    lastValidSpeakerNotes: "note text",
    saving: false,
    error: null,
    conflict: false,
    status: "saved",
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<DeckDraftSnapshot> = {}): DeckDraftSnapshot {
  const slide = makeSlideState();
  return {
    title: "My Deck",
    titleVersion: 5,
    titleDirty: false,
    titleValid: true,
    titleSaving: false,
    titleError: null,
    titleConflict: false,
    titleStatus: "saved",
    slides: { "slide-1": slide },
    order: ["slide-1"],
    globalStatus: "saved",
    dirty: false,
    ...overrides,
  };
}

describe("channelKey", () => {
  it("returns TITLE_KEY for the title channel", () => {
    expect(channelKey("anything", "title")).toBe(TITLE_KEY);
  });

  it("returns slideId:channel for data and note channels", () => {
    expect(channelKey("slide-1", "data")).toBe("slide-1:data");
    expect(channelKey("slide-1", "note")).toBe("slide-1:note");
  });
});

describe("channelValue", () => {
  it("returns the snapshot title for the title channel", () => {
    const snap = makeSnapshot({ title: "My Title" });
    expect(channelValue(snap, "ignored", "title")).toBe("My Title");
  });

  it("returns canonical dataJson for the data channel", () => {
    const snap = makeSnapshot();
    const result = channelValue(snap, "slide-1", "data");
    expect(result).toContain("Hello");
  });

  it("returns normalized note for the note channel", () => {
    const snap = makeSnapshot({
      slides: { "slide-1": makeSlideState({ speakerNotes: "hello" }) },
    });
    expect(channelValue(snap, "slide-1", "note")).toBe("hello");
  });

  it("preserves note text verbatim (normalizeSpeakerNote only nulls whitespace-only)", () => {
    const snap = makeSnapshot({
      slides: { "slide-1": makeSlideState({ speakerNotes: "  hello  " }) },
    });
    expect(channelValue(snap, "slide-1", "note")).toBe("  hello  ");
  });

  it("returns empty string for a whitespace-only note (normalized to null)", () => {
    const snap = makeSnapshot({
      slides: { "slide-1": makeSlideState({ speakerNotes: "   " }) },
    });
    expect(channelValue(snap, "slide-1", "note")).toBe("");
  });

  it("returns empty string for a missing slide", () => {
    const snap = makeSnapshot({ slides: {}, order: [] });
    expect(channelValue(snap, "missing", "data")).toBe("");
    expect(channelValue(snap, "missing", "note")).toBe("");
  });

  it("returns empty string for a null note", () => {
    const snap = makeSnapshot({
      slides: { "slide-1": makeSlideState({ speakerNotes: null }) },
    });
    expect(channelValue(snap, "slide-1", "note")).toBe("");
  });
});

describe("channelConfirmed", () => {
  it("returns confirmedTitle and titleVersion for the title channel", () => {
    const snap = makeSnapshot({ titleVersion: 7 });
    const result = channelConfirmed(new Map(), new Map(), "Confirmed Title", snap, "ignored", "title");
    expect(result).toEqual({ value: "Confirmed Title", version: 7 });
  });

  it("returns confirmedData value and slide version for the data channel", () => {
    const snap = makeSnapshot();
    const confirmedData = new Map([["slide-1", "confirmed-json"]]);
    const result = channelConfirmed(confirmedData, new Map(), "", snap, "slide-1", "data");
    expect(result).toEqual({ value: "confirmed-json", version: 3 });
  });

  it("returns confirmedNote value and slide version for the note channel", () => {
    const snap = makeSnapshot();
    const confirmedNote = new Map([["slide-1", "confirmed note"]]);
    const result = channelConfirmed(new Map(), confirmedNote, "", snap, "slide-1", "note");
    expect(result).toEqual({ value: "confirmed note", version: 3 });
  });

  it("returns empty value and version 0 for a missing slide", () => {
    const snap = makeSnapshot({ slides: {}, order: [] });
    const result = channelConfirmed(new Map(), new Map(), "", snap, "missing", "data");
    expect(result).toEqual({ value: "", version: 0 });
  });

  it("returns empty string for a missing confirmed entry", () => {
    const snap = makeSnapshot();
    const result = channelConfirmed(new Map(), new Map(), "", snap, "slide-1", "data");
    expect(result.value).toBe("");
    expect(result.version).toBe(3);
  });
});

describe("channelServerValue", () => {
  const fresh: DeckDraftServerState = {
    title: "Server Title",
    titleVersion: 10,
    slides: [
      {
        id: "slide-1",
        data: { type: "content", title: "Server Hello" } as SlideData,
        timerSeconds: null,
        speakerNotes: "server note",
        version: 8,
        imageId: null,
      },
    ],
  };

  it("returns server title and version for the title channel", () => {
    const result = channelServerValue(fresh, "ignored", "title");
    expect(result).toEqual({ value: "Server Title", version: 10 });
  });

  it("returns canonical dataJson and version for the data channel", () => {
    const result = channelServerValue(fresh, "slide-1", "data");
    expect(result).not.toBeNull();
    if (result === null) return;
    expect(result.value).toContain("Server Hello");
    expect(result.version).toBe(8);
  });

  it("returns normalized note and version for the note channel", () => {
    const result = channelServerValue(fresh, "slide-1", "note");
    expect(result).toEqual({ value: "server note", version: 8 });
  });

  it("returns null when the slide is gone server-side", () => {
    expect(channelServerValue(fresh, "missing", "data")).toBeNull();
    expect(channelServerValue(fresh, "missing", "note")).toBeNull();
  });

  it("handles null speakerNotes on the server", () => {
    const freshWithNull: DeckDraftServerState = {
      ...fresh,
      slides: [
        {
          id: "slide-1",
          data: { type: "content", title: "Server Hello" } as SlideData,
          timerSeconds: null,
          speakerNotes: null,
          version: 8,
          imageId: null,
        },
      ],
    };
    const result = channelServerValue(freshWithNull, "slide-1", "note");
    expect(result).toEqual({ value: "", version: 8 });
  });
});
