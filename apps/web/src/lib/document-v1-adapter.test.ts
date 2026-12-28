import { describe, expect, it } from "vitest";

import {
  t,
  type SessionPhase,
  type SlideData,
  type SlideTypeName,
} from "@slide-solution/shared";
import { getSlideDefinition } from "@slide-solution/shared/authoring";

import {
  buildRestoreSlideInput,
  buildRestoreSlidesInput,
  buildUpdateSlideInput,
  parseDocumentEnvelope,
  parseHistoricalSlideRow,
  projectDraftDocument,
  projectPublicSlide,
  readHistoricalDocument,
  UnknownDocumentFormatError,
  UnrecognizedHistoricalFormatError,
  type HistoricalSlideRow,
} from "./document-v1-adapter";

// Tests of the V1 adapters: historical row reading with
// format recognition, envelope parsing with localized refusal of unknown
// versions, mutation construction, explicit role/phase public projection,
// and fixture round-trips without business loss (answer order included).

function defaultData(type: SlideTypeName): SlideData {
  const def = getSlideDefinition(type);
  if (!def) throw new Error(`no definition for ${type}`);
  return def.defaultData();
}

function row(id: string, position: number, type: SlideTypeName, overrides: Partial<HistoricalSlideRow> = {}): HistoricalSlideRow {
  return {
    id,
    position,
    type,
    data: defaultData(type),
    timerSeconds: type === "content" || type === "spinner" || type === "leaderboard" ? null : 30,
    speakerNotes: null,
    imageId: null,
    ...overrides,
  };
}

describe("readHistoricalDocument", () => {
  it("reads rows into a validated document, ordered by position", () => {
    const doc = readHistoricalDocument(
      { id: "deck-1", title: "Historical deck" },
      [row("b", 1, "poll"), row("a", 0, "content")],
    );
    expect(doc.schemaVersion).toBe(1);
    expect(doc.slideOrder).toEqual(["a", "b"]);
    expect(doc.slides.a?.data.type).toBe("content");
    // Logical ids initialize from the persisted row ids (documented limit).
    expect(doc.slides.a?.id).toBe("a");
  });

  it("preserves the stable media reference and normalizes notes", () => {
    const doc = readHistoricalDocument({ id: "d", title: "T" }, [
      row("a", 0, "content", {
        data: { type: "content", title: "", body: "" },
        imageId: "media-1",
        speakerNotes: "   ",
      }),
    ]);
    expect(doc.slides.a?.imageId).toBe("media-1");
    expect(doc.slides.a?.speakerNotes).toBeNull();
  });

  it("refuses a row whose type column disagrees with data.type", () => {
    expect(() =>
      readHistoricalDocument({ id: "d", title: "T" }, [row("a", 0, "poll", { data: defaultData("content") })]),
    ).toThrowError(UnrecognizedHistoricalFormatError);
  });

  it("refuses a row with unparseable data", () => {
    expect(() =>
      readHistoricalDocument({ id: "d", title: "T" }, [row("a", 0, "content", { data: { type: "future-type" } })]),
    ).toThrowError(UnrecognizedHistoricalFormatError);
  });

  it("refuses a row violating the V1 slide rules (timer on a non-timed type)", () => {
    expect(() =>
      readHistoricalDocument({ id: "d", title: "T" }, [row("a", 0, "spinner", { timerSeconds: 30 })]),
    ).toThrowError(UnrecognizedHistoricalFormatError);
  });
});

describe("parseDocumentEnvelope", () => {
  const envelope = () =>
    readHistoricalDocument({ id: "deck-1", title: "T" }, [row("a", 0, "content")]);

  it("reads a schemaVersion 1 envelope", () => {
    const doc = parseDocumentEnvelope(envelope());
    expect(doc.slideOrder).toEqual(["a"]);
  });

  it("refuses a future version with a localized error key", () => {
    const future = { ...envelope(), schemaVersion: 2 };
    let caught: unknown;
    try {
      parseDocumentEnvelope(future);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(UnknownDocumentFormatError);
    const err = caught as UnknownDocumentFormatError;
    expect(err.messageKey).toBe("editor.unknown_document_format");
    // The refusal is localized in every supported locale.
    for (const locale of ["en", "fr", "de", "zh-CN"] as const) {
      const message = t(err.messageKey, undefined, locale);
      expect(message).not.toBe(err.messageKey);
      expect(message.length).toBeGreaterThan(10);
    }
  });

  it("refuses an envelope without any version", () => {
    const noVersion = { ...envelope(), schemaVersion: undefined };
    expect(() => parseDocumentEnvelope(noVersion)).toThrowError(UnknownDocumentFormatError);
    expect(() => parseDocumentEnvelope(null)).toThrowError(UnknownDocumentFormatError);
    expect(() => parseDocumentEnvelope("not an object")).toThrowError(UnknownDocumentFormatError);
  });
});

describe("mutation construction", () => {
  it("builds the restore input from the document, position deduced, media preserved", () => {
    const doc = readHistoricalDocument({ id: "deck-1", title: "T" }, [
      row("a", 0, "content"),
      row("b", 1, "pickanswer", { imageId: "media-9" }),
    ]);
    const input = buildRestoreSlideInput(doc, "b", 7);
    expect(input).toMatchObject({
      deckId: "deck-1",
      structureVersion: 7,
      position: 1,
      type: "pickanswer",
      imageId: "media-9",
    });
  });

  it("honours an explicit position override (re-insert after deletion)", () => {
    const doc = readHistoricalDocument({ id: "deck-1", title: "T" }, [row("a", 0, "content")]);
    expect(buildRestoreSlideInput(doc, "a", 3, 5).position).toBe(5);
  });

  it("builds the update input with the version from the synchronization layer", () => {
    const doc = readHistoricalDocument({ id: "deck-1", title: "T" }, [row("a", 0, "content")]);
    const input = buildUpdateSlideInput(doc, "a", 42);
    expect(input).toMatchObject({ deckId: "deck-1", slideId: "a", version: 42 });
    expect(input.data.type).toBe("content");
  });

  it("reads a legacy content duration but normalizes every write construction", () => {
    const doc = readHistoricalDocument({ id: "deck-1", title: "T" }, [
      row("a", 0, "content", { timerSeconds: 45 }),
    ]);
    expect(doc.slides.a?.timerSeconds).toBe(45);
    expect(buildUpdateSlideInput(doc, "a", 42).timerSeconds).toBeNull();
    expect(buildRestoreSlideInput(doc, "a", 3).timerSeconds).toBeNull();
    expect(buildRestoreSlidesInput(doc, ["a"], 3, { a: 0 }).slides[0]?.timerSeconds).toBeNull();
  });

  it("preserves legacy null timers for other interactive types", () => {
    const doc = readHistoricalDocument({ id: "deck-1", title: "T" }, [
      row("a", 0, "poll", { timerSeconds: null }),
    ]);
    const slide = doc.slides.a;
    if (!slide) throw new Error("Missing poll");
    expect(buildUpdateSlideInput(doc, "a", 42).timerSeconds).toBeNull();
    expect(buildRestoreSlideInput(doc, "a", 3).timerSeconds).toBeNull();
    expect(projectPublicSlide(slide, 0, "show", null, "public").timerSeconds).toBeNull();
  });

  it("refuses to construct writes for an unknown slide", () => {
    const doc = readHistoricalDocument({ id: "deck-1", title: "T" }, [row("a", 0, "content")]);
    expect(() => buildRestoreSlideInput(doc, "ghost", 1)).toThrowError(/not in the document/);
    expect(() => buildUpdateSlideInput(doc, "ghost", 1)).toThrowError(/not in the document/);
  });
});

describe("projectPublicSlide (explicit role/phase filter)", () => {
  const pickanswer = parseHistoricalSlideRow(
    row("q", 0, "pickanswer", {
      data: { ...defaultData("pickanswer"), correctIndex: 1, correctIndexes: [1] },
      speakerNotes: "private note",
      imageId: "media-1",
    }),
  );

  it("never leaks private notes or media references, for any role", () => {
    for (const role of ["host", "public"] as const) {
      const pub = projectPublicSlide(pickanswer, 0, "show", "https://img", role);
      expect(JSON.stringify(pub)).not.toContain("private note");
      expect(JSON.stringify(pub)).not.toContain("media-1");
      expect(pub.imageUrl).toBe("https://img");
    }
  });

  it("masks solutions before reveal for the public role", () => {
    const phases: SessionPhase[] = ["show", "locked"];
    for (const phase of phases) {
      const pub = projectPublicSlide(pickanswer, 0, phase, null, "public");
      expect(JSON.stringify(pub.data)).not.toContain("correctIndex");
    }
    const revealed = projectPublicSlide(pickanswer, 0, "reveal", null, "public");
    expect(JSON.stringify(revealed.data)).toContain("correctIndex");
  });

  it("keeps the full data for the host role (owner view)", () => {
    const pub = projectPublicSlide(pickanswer, 0, "show", null, "host");
    expect(JSON.stringify(pub.data)).toContain("correctIndex");
  });
});

describe("projectDraftDocument", () => {
  it("projects valid draft values into a document", () => {
    const doc = projectDraftDocument({
      deckId: "deck-1",
      title: "Draft deck",
      order: ["a"],
      slides: {
        a: {
          id: "a",
          data: defaultData("content"),
          timerSeconds: 30,
          speakerNotes: "note",
          imageId: null,
        },
      },
    });
    expect(doc.slideOrder).toEqual(["a"]);
    expect(doc.slides.a?.speakerNotes).toBe("note");
  });

  it("refuses invalid draft values (they stay in the draft)", () => {
    expect(() =>
      projectDraftDocument({
        deckId: "deck-1",
        title: "T",
        order: ["a"],
        slides: {
          a: {
            id: "a",
            data: { type: "pickanswer", options: ["x"], title: "", question: "", correctIndexes: [] } as SlideData,
            timerSeconds: 30,
            speakerNotes: null,
            imageId: null,
          },
        },
      }),
    ).toThrowError();
  });
});

describe("fixture round-trips without business loss", () => {
  // A historical deck fixture: several types, CJK text, a private note, a
  // media reference and a quiz whose answer order matters.
  const historicalRows = (): HistoricalSlideRow[] => [
    row("s1", 0, "content", {
      data: { type: "content", title: "标题", body: "第一段" },
      speakerNotes: ".note privée",
      imageId: "media-1",
    }),
    row("s2", 1, "pickanswer", {
      data: {
        ...defaultData("pickanswer"),
        question: "Question ?",
        options: ["Alpha", "Beta", "Gamma"],
        correctIndex: 2,
        correctIndexes: [2],
      },
    }),
    row("s3", 2, "matchpairs", {
      data: {
        ...defaultData("matchpairs"),
        pairs: [
          { prompt: "P1", answer: "A1" },
          { prompt: "P2", answer: "A2" },
        ],
      },
    }),
  ];

  it("read -> write construction -> re-read preserves every business value", () => {
    const doc = readHistoricalDocument({ id: "deck-1", title: "Fixture" }, historicalRows());
    // Write construction for every slide, then re-read those values as rows.
    const rewritten = doc.slideOrder.map((id, position) => {
      const restore = buildRestoreSlideInput(doc, id, 0, position);
      return {
        id,
        position: restore.position,
        type: restore.type,
        data: restore.data,
        timerSeconds: restore.timerSeconds,
        speakerNotes: restore.speakerNotes,
        imageId: restore.imageId,
      };
    });
    const reread = readHistoricalDocument({ id: "deck-1", title: "Fixture" }, rewritten);
    expect(reread.slideOrder).toEqual(doc.slideOrder);
    for (const id of doc.slideOrder) {
      expect(reread.slides[id]).toEqual(doc.slides[id]);
    }
    // The answer order and direction survive the round trip.
    const quiz = reread.slides.s2?.data as { options: string[]; correctIndexes: number[] };
    expect(quiz.options).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(quiz.correctIndexes).toEqual([2]);
    const pairs = reread.slides.s3?.data as { pairs: Array<{ prompt: string; answer: string }> };
    expect(pairs.pairs[0]).toEqual({ prompt: "P1", answer: "A1" });
    // CJK text and the media reference survive.
    expect((reread.slides.s1?.data as { body: string }).body).toBe("第一段");
    expect(reread.slides.s1?.imageId).toBe("media-1");
  });

  it("a session fixture reads and projects per phase without leaking notes", () => {
    // Frozen SessionSlide-like rows (no notes selected, as in getById).
    const sessionRows = historicalRows().map((r) => ({ ...r, speakerNotes: undefined }));
    const doc = readHistoricalDocument({ id: "deck-1", title: "Fixture" }, sessionRows);
    for (const [index, id] of doc.slideOrder.entries()) {
      const slide = doc.slides[id];
      if (!slide) continue;
      const pub = projectPublicSlide(slide, index, "show", null, "public");
      expect(JSON.stringify(pub)).not.toContain("note privée");
    }
  });
});
