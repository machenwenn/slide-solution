import { describe, expect, it } from "vitest";

import type { SlideData } from "@slide-solution/shared";
import { EffectiveSlideMerge } from "./effective-slides";

// Unit tests for the effective-slide merge: O(n) indexed
// merge and reference preservation for unmodified slides.

function data(body: string): SlideData {
  return { type: "content", title: "T", body };
}

function draft(body: string, version = 1) {
  return {
    data: data(body),
    timerSeconds: 30,
    speakerNotes: `note-${body}`,
    version,
    imageId: null,
  };
}

function server(id: string, position: number) {
  return { id, position, type: "content" };
}

describe("EffectiveSlideMerge", () => {
  it("merges server rows with draft values and synthesizes disappeared slides", () => {
    const merge = new EffectiveSlideMerge();
    const serverById = new Map([
      ["a", server("a", 0)],
      ["b", server("b", 1)],
    ]);
    const slides = merge.compute(
      ["a", "b", "gone"],
      { a: draft("A"), b: draft("B"), gone: draft("G") },
      serverById,
    );
    expect(slides.map((s) => s.id)).toEqual(["a", "b", "gone"]);
    // Server row: identity, position and type come from the server, business
    // values from the draft.
    expect(slides[0]).toMatchObject({
      id: "a",
      position: 0,
      type: "content",
      timerSeconds: 30,
      speakerNotes: "note-A",
      version: 1,
    });
    expect((slides[0]?.data as { body: string }).body).toBe("A");
    // Disappeared server-side: synthesized from the draft at its index.
    expect(slides[2]).toMatchObject({ id: "gone", position: 2, type: "content" });
    expect((slides[2]?.data as { body: string }).body).toBe("G");
  });

  it("skips order entries without a draft", () => {
    const merge = new EffectiveSlideMerge();
    const slides = merge.compute(["a", "b"], { a: draft("A") }, new Map([["a", server("a", 0)]]));
    expect(slides.map((s) => s.id)).toEqual(["a"]);
  });

  it("preserves the identity of unmodified slides across recomputes", () => {
    const merge = new EffectiveSlideMerge();
    const serverById = new Map([
      ["a", server("a", 0)],
      ["b", server("b", 1)],
      ["c", server("c", 2)],
    ]);
    const drafts = { a: draft("A"), b: draft("B"), c: draft("C") };
    const first = merge.compute(["a", "b", "c"], drafts, serverById);

    // Same inputs: every row keeps its identity.
    const second = merge.compute(["a", "b", "c"], drafts, serverById);
    expect(second[0]).toBe(first[0]);
    expect(second[1]).toBe(first[1]);
    expect(second[2]).toBe(first[2]);

    // The store re-creates draft objects on every publish: fresh draft
    // objects with the SAME business values must still hit the cache.
    const refreshed = { a: { ...drafts.a }, b: { ...drafts.b }, c: { ...drafts.c } };
    const third = merge.compute(["a", "b", "c"], refreshed, serverById);
    expect(third[0]).toBe(first[0]);
    expect(third[1]).toBe(first[1]);
    expect(third[2]).toBe(first[2]);

    // A keystroke in slide b re-creates only that row.
    const edited = { ...refreshed, b: draft("B2") };
    const fourth = merge.compute(["a", "b", "c"], edited, serverById);
    expect(fourth[0]).toBe(first[0]);
    expect(fourth[1]).not.toBe(first[1]);
    expect(fourth[2]).toBe(first[2]);
    expect((fourth[1]?.data as { body: string }).body).toBe("B2");
  });

  it("re-creates a row when its position, version or server row changes", () => {
    const merge = new EffectiveSlideMerge();
    const serverById = new Map([
      ["a", server("a", 0)],
      ["b", server("b", 1)],
    ]);
    const drafts = { a: draft("A"), b: draft("B") };
    const first = merge.compute(["a", "b"], drafts, serverById);

    // Reorder: the moved row is re-created (its index changed).
    const moved = merge.compute(["b", "a"], drafts, serverById);
    expect(moved[0]).not.toBe(first[1]);
    expect(moved[1]).not.toBe(first[0]);

    // New server row identity (a resync): re-created even with equal fields.
    const resynced = new Map([
      ["a", server("a", 0)],
      ["b", server("b", 1)],
    ]);
    const after = merge.compute(["a", "b"], drafts, resynced);
    expect(after[0]).not.toBe(first[0]);

    // A new confirmed version re-creates the row.
    const versioned = { ...drafts, a: draft("A", 2) };
    const bumped = merge.compute(["a", "b"], versioned, resynced);
    expect(bumped[0]).not.toBe(after[0]);
    expect(bumped[1]).toBe(after[1]);
  });

  it("carries review metadata and invalidates the row when it clears", () => {
    const merge = new EffectiveSlideMerge();
    const serverById = new Map([["a", server("a", 0)]]);
    const contentReview = {
      reason: "surface-layout",
      normalizationBlocked: true,
      sourceData: { type: "content", title: "T", body: "raw" },
      sourceImageId: null,
    } as const;
    const reviewed = { ...draft("candidate"), contentReview, sourceMediaWritesRequired: true };
    const first = merge.compute(["a"], { a: reviewed }, serverById);
    expect(first[0]?.contentReview).toBe(contentReview);
    expect(first[0]?.sourceMediaWritesRequired).toBe(true);

    const second = merge.compute(["a"], { a: { ...reviewed } }, serverById);
    expect(second[0]).toBe(first[0]);
    const cleared = merge.compute(["a"], { a: draft("candidate") }, serverById);
    expect(cleared[0]).not.toBe(first[0]);
    expect(cleared[0]?.contentReview).toBeUndefined();
    expect(cleared[0]?.sourceMediaWritesRequired).toBeUndefined();
  });

  it("drops disappeared slides from the cache", () => {
    const merge = new EffectiveSlideMerge();
    const serverById = new Map([["a", server("a", 0)]]);
    const first = merge.compute(["a"], { a: draft("A") }, serverById);
    const empty = merge.compute([], {}, serverById);
    expect(empty).toEqual([]);
    // Re-adding the same slide re-creates the row (the cache was reset).
    const again = merge.compute(["a"], { a: draft("A") }, serverById);
    expect(again[0]).not.toBe(first[0]);
  });
});
