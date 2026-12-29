import { describe, expect, it } from "vitest";

import {
  advanceDocumentState,
  assetIdSchema,
  canonicalSlideDataJson,
  initialDocumentState,
  LocalRevision,
  parsePresentationDocumentV1,
  sameSlideData,
  slidePosition,
  slideTypeConcordanceError,
  type PresentationDocumentV1,
  type SlideDocumentV1,
} from "./document-v1";
import { deckTitleSchema, DECK_TITLE_MAX_LENGTH } from "./deck";
import { SLIDE_TYPES, type SlideData, type SlideTypeName } from "../slides";
import { getSlideDefinition } from "../slides/authoring";
import { SPEAKER_NOTE_MAX_LENGTH } from "./speaker-notes";
import { SLIDE_TIMER_MAX_SECONDS, SLIDE_TIMER_MIN_SECONDS } from "../session/timer";

// V1 contract verification without a browser: the
// invariants, every current slide type, Chinese characters, empty notes,
// media references, invalid orders and key-permuted equivalent objects.

function defaultData(type: SlideTypeName): SlideData {
  const def = getSlideDefinition(type);
  if (!def) throw new Error(`no definition for ${type}`);
  return def.defaultData();
}

function slide(id: string, type: SlideTypeName, overrides: Partial<SlideDocumentV1> = {}): SlideDocumentV1 {
  const data = defaultData(type);
  return {
    id,
    data,
    timerSeconds: data.type === "content" || data.type === "spinner" || data.type === "leaderboard" ? null : 30,
    speakerNotes: null,
    imageId: null,
    ...overrides,
  };
}

function document(slides: SlideDocumentV1[], title = "My deck"): PresentationDocumentV1 {
  return {
    schemaVersion: 1,
    id: "deck-1",
    title,
    slideOrder: slides.map((s) => s.id),
    slides: Object.fromEntries(slides.map((s) => [s.id, s])),
  };
}

describe("presentationDocumentV1Schema invariants", () => {
  it("accepts a valid document and deduces positions from the order", () => {
    const doc = parsePresentationDocumentV1(document([slide("a", "content"), slide("b", "poll")]));
    expect(doc.slideOrder).toEqual(["a", "b"]);
    expect(slidePosition(doc, "a")).toBe(0);
    expect(slidePosition(doc, "b")).toBe(1);
    expect(slidePosition(doc, "missing")).toBe(-1);
  });

  it("rejects duplicate ids in the order", () => {
    const doc = document([slide("a", "content")]);
    expect(() =>
      parsePresentationDocumentV1({ ...doc, slideOrder: ["a", "a"] }),
    ).toThrowError(/Duplicate slide id/);
  });

  it("rejects an order referencing a missing slide", () => {
    const doc = document([slide("a", "content")]);
    expect(() => parsePresentationDocumentV1({ ...doc, slideOrder: ["a", "ghost"] })).toThrowError(
      /missing slide/,
    );
  });

  it("rejects a slide key missing from the order", () => {
    const doc = document([slide("a", "content"), slide("b", "poll")]);
    expect(() => parsePresentationDocumentV1({ ...doc, slideOrder: ["a"] })).toThrowError(
      /missing from slideOrder/,
    );
  });

  it("rejects a slide whose id does not match its record key", () => {
    const doc = document([slide("a", "content")]);
    const inconsistent = {
      ...doc,
      slides: { a: { ...doc.slides.a, id: "other" } },
    };
    expect(() => parsePresentationDocumentV1(inconsistent)).toThrowError(/record key/);
  });

  it("rejects an unknown schemaVersion", () => {
    const doc = document([slide("a", "content")]);
    expect(() => parsePresentationDocumentV1({ ...doc, schemaVersion: 2 })).toThrowError();
    expect(() => parsePresentationDocumentV1({ ...doc, schemaVersion: undefined })).toThrowError();
  });

  it("enforces the existing title rules", () => {
    expect(deckTitleSchema.safeParse("").success).toBe(false);
    const doc = document([slide("a", "content")]);
    expect(() => parsePresentationDocumentV1({ ...doc, title: "" })).toThrowError();
    expect(() =>
      parsePresentationDocumentV1({ ...doc, title: "x".repeat(DECK_TITLE_MAX_LENGTH + 1) }),
    ).toThrowError();
    expect(parsePresentationDocumentV1({ ...doc, title: "  padded  " }).title).toBe("padded");
  });
});

describe("every current slide type", () => {
  it("validates a document holding one slide of each registered type", () => {
    const slides = SLIDE_TYPES.map((type, i) => slide(`s${i}`, type));
    const doc = parsePresentationDocumentV1(document(slides));
    expect(doc.slideOrder).toHaveLength(SLIDE_TYPES.length);
    for (const [i, type] of SLIDE_TYPES.entries()) {
      expect(doc.slides[`s${i}`]?.data.type).toBe(type);
    }
  });

  it("enforces timer bounds and keeps legacy content durations readable", () => {
    expect(() =>
      parsePresentationDocumentV1(document([slide("a", "poll", { timerSeconds: SLIDE_TIMER_MIN_SECONDS - 1 })])),
    ).toThrowError();
    expect(() =>
      parsePresentationDocumentV1(document([slide("a", "poll", { timerSeconds: SLIDE_TIMER_MAX_SECONDS + 1 })])),
    ).toThrowError();
    expect(
      parsePresentationDocumentV1(document([slide("a", "poll", { timerSeconds: null })])).slides.a
        ?.timerSeconds,
    ).toBeNull();
    expect(
      parsePresentationDocumentV1(document([slide("a", "content", { timerSeconds: 45 })])).slides.a
        ?.timerSeconds,
    ).toBe(45);
    expect(() =>
      parsePresentationDocumentV1(document([slide("a", "spinner", { timerSeconds: 30 })])),
    ).toThrowError(/no timer/);
    expect(() =>
      parsePresentationDocumentV1(document([slide("a", "leaderboard", { timerSeconds: 30 })])),
    ).toThrowError(/no timer/);
  });
});

describe("Chinese characters and notes", () => {
  it("accepts CJK text in title, data and notes", () => {
    const data = { type: "content", title: "标题", body: "正文内容" } as SlideData;
    const doc = parsePresentationDocumentV1(
      document([slide("a", "content", { data, speakerNotes: "备注：第①条" })], "演示文稿"),
    );
    expect(doc.title).toBe("演示文稿");
    expect(doc.slides.a?.speakerNotes).toBe("备注：第①条");
  });

  it("counts note length in code points, not UTF-16 units", () => {
    const ok = "你".repeat(SPEAKER_NOTE_MAX_LENGTH);
    const over = "你".repeat(SPEAKER_NOTE_MAX_LENGTH + 1);
    expect(
      parsePresentationDocumentV1(document([slide("a", "content", { speakerNotes: ok })])).slides.a
        ?.speakerNotes,
    ).toBe(ok);
    expect(() =>
      parsePresentationDocumentV1(document([slide("a", "content", { speakerNotes: over })])),
    ).toThrowError();
  });

  it("accepts empty and null notes", () => {
    expect(
      parsePresentationDocumentV1(document([slide("a", "content", { speakerNotes: null })])).slides.a
        ?.speakerNotes,
    ).toBeNull();
    expect(
      parsePresentationDocumentV1(document([slide("a", "content", { speakerNotes: "" })])).slides.a
        ?.speakerNotes,
    ).toBe("");
  });
});

describe("media references", () => {
  it("accepts a stable opaque id or null", () => {
    expect(assetIdSchema.safeParse(null).success).toBe(false);
    expect(assetIdSchema.safeParse("media-abc123").success).toBe(true);
    expect(
      parsePresentationDocumentV1(document([slide("a", "content", {
        data: { type: "content", title: "", body: "" },
        imageId: "media-abc123",
      })])).slides.a?.imageId,
    ).toBe("media-abc123");
    expect(parsePresentationDocumentV1(document([slide("a", "content")])).slides.a?.imageId).toBeNull();
  });

  it("rejects URLs, disk paths and inline bytes", () => {
    expect(assetIdSchema.safeParse("https://cdn.example.com/x.png").success).toBe(false);
    expect(assetIdSchema.safeParse("/var/media/x.png").success).toBe(false);
    expect(assetIdSchema.safeParse("data:image/png;base64,AAAA").success).toBe(false);
    expect(assetIdSchema.safeParse("blob:http://localhost/1234").success).toBe(false);
    expect(assetIdSchema.safeParse("").success).toBe(false);
  });
});

describe("type concordance", () => {
  it("detects a divergence between the historical row type and data.type", () => {
    const data = defaultData("content");
    expect(slideTypeConcordanceError("content", data)).toBeNull();
    expect(slideTypeConcordanceError("poll", data)).toMatch(/does not match/);
  });
});

describe("structural equality", () => {
  it("treats key-permuted objects as equal", () => {
    const a = { type: "content", title: "T", body: "B" } as SlideData;
    const b = { body: "B", type: "content", title: "T" } as SlideData;
    expect(sameSlideData(a, b)).toBe(true);
    expect(canonicalSlideDataJson(a)).toBe(canonicalSlideDataJson(b));
  });

  it("respects array order: reordered answers are a real change", () => {
    const base = defaultData("pickanswer") as unknown as { options: unknown[] };
    const reordered = { ...defaultData("pickanswer"), options: [...base.options].reverse() } as SlideData;
    expect(sameSlideData(defaultData("pickanswer"), reordered)).toBe(false);
  });

  it("compares nested structures key-order independently", () => {
    const a = defaultData("matchpairs") as unknown as { pairs: Array<Record<string, unknown>> };
    const permuted = {
      ...defaultData("matchpairs"),
      pairs: a.pairs.map((p) => Object.fromEntries(Object.entries(p).reverse())),
    } as SlideData;
    expect(sameSlideData(defaultData("matchpairs"), permuted)).toBe(true);
  });
});

describe("local revision", () => {
  it("starts at zero and advances once per effective transaction", () => {
    const revision = new LocalRevision();
    expect(revision.value).toBe(0);
    expect(revision.advance()).toBe(1);
    expect(revision.advance()).toBe(2);
    expect(revision.value).toBe(2);
  });

  it("initialDocumentState starts at zero and advanceDocumentState increments once", () => {
    const doc = document([slide("a", "content")]);
    const initial = initialDocumentState(doc);
    expect(initial.revision).toBe(0);
    expect(initial.document).toBe(doc);
    // An effective keystroke advances the revision even when it merges with
    // the previous history entry; confirmations never call advance.
    const afterEdit = advanceDocumentState(initial, doc);
    expect(afterEdit.revision).toBe(1);
    const afterUndo = advanceDocumentState(afterEdit, doc);
    expect(afterUndo.revision).toBe(2);
    expect(afterUndo.document).toBe(doc);
  });
});
