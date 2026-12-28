import {
  contentDataFromGraphic,
  contentGraphic,
  convertLegacyContentToGraphic,
  currentGraphicDocument,
  type ContentSlideData,
  type SlideData,
} from "@slide-solution/shared";
import { describe, expect, it, vi } from "vitest";
import {
  structuralContentSource,
  toContentDraftInput,
} from "./content-draft";
import {
  DeckDraftStore,
  type DeckDraftMutations,
  type SlideDraftInput,
} from "./deck-draft-store";
import { CommandHistory, createStoreApplier } from "./editor-commands";
import { patchGraphicTextElement } from "./graphic-editing";

function setup(input: SlideDraftInput) {
  const updateSlide = vi.fn((mutation: {
    data: SlideData;
    timerSeconds: number | null;
    imageId?: string | null;
    graphicConversionUndo?: boolean;
    version: number;
  }) => Promise.resolve({
    data: mutation.data,
    timerSeconds: mutation.timerSeconds,
    imageId: mutation.imageId ?? null,
    version: mutation.version + 1,
  }));
  const updateSpeakerNote = vi.fn((mutation: {
    note: string | null;
    version: number;
  }) => Promise.resolve({
    speakerNotes: mutation.note,
    version: mutation.version + 1,
  }));
  const mutations: DeckDraftMutations = {
    updateSlide,
    updateSpeakerNote,
    renameDeck: (mutation) => Promise.resolve({
      title: mutation.title,
      version: mutation.version + 1,
    }),
  };
  const store = new DeckDraftStore({
    deckId: "deck",
    title: "Deck",
    titleVersion: 0,
    slides: [input],
    mutations,
    debounceMs: 10_000,
  });
  return { store, updateSlide, updateSpeakerNote };
}

function serverSlide(data: ContentSlideData, imageId: string | null = null) {
  return toContentDraftInput({
    id: "slide",
    data,
    timerSeconds: 45,
    speakerNotes: "Private note",
    version: 3,
    imageId,
  });
}

function editTitle(data: SlideData, text: string): SlideData {
  if (data.type !== "content") throw new Error("Missing content");
  const graphic = currentGraphicDocument(data.graphic);
  if (graphic?.schemaVersion !== 2) throw new Error("Missing canonical graphic");
  const titleId = graphic.readingOrder.find((id) => graphic.elements[id]?.role === "title");
  if (!titleId) throw new Error("Missing title");
  return contentDataFromGraphic(patchGraphicTextElement(graphic, titleId, { text }));
}

describe("canonical content draft persistence", () => {
  it("writes ready V1 normalization only with the first edit and keeps Undo and Redo canonical", async () => {
    const source = contentDataFromGraphic(contentGraphic.createGraphicPreset("title", {
      labels: { title: "Title", subtitle: "Subtitle" },
      createId: (role) => role,
    }));
    const input = serverSlide(source);
    expect(input.data).toMatchObject({ graphic: { schemaVersion: 2 } });
    expect(input.sourceMediaWritesRequired).toBe(true);
    const { store, updateSlide } = setup(input);
    const history = new CommandHistory(createStoreApplier(store));
    const unsubscribe = store.onBusinessChange((change) => history.handle(change));

    await store.flushAll();
    expect(updateSlide).toHaveBeenCalledTimes(0);
    expect(store.getSnapshot().slides.slide?.version).toBe(3);

    const canonicalOriginal = store.getSnapshot().slides.slide?.data;
    if (!canonicalOriginal) throw new Error("Missing canonical original");
    store.setSlideData(
      "slide",
      editTitle(canonicalOriginal, "Edited"),
      null,
      true,
      "",
      null,
      ["graphic:title:text"],
    );
    expect(history.undoDepth).toBe(1);
    expect(store.getSnapshot().slides.slide?.sourceMediaWritesRequired).toBeUndefined();
    await store.flushAll();
    expect(updateSlide).toHaveBeenCalledTimes(1);
    expect(updateSlide.mock.calls[0]?.[0]).toMatchObject({
      imageId: null,
      graphicConversionUndo: false,
      version: 3,
    });

    await history.undo();
    expect(store.getSnapshot().slides.slide?.data).toEqual(canonicalOriginal);
    expect(store.getSnapshot().slides.slide?.data).toMatchObject({ graphic: { schemaVersion: 2 } });
    await store.flushAll();
    await history.redo();
    await store.flushAll();

    expect(updateSlide).toHaveBeenCalledTimes(3);
    expect(updateSlide.mock.calls.map((call) => (
      call[0].data.type === "content" ? call[0].data.graphic?.schemaVersion : null
    ))).toEqual([2, 2, 2]);
    expect(updateSlide.mock.calls.every((call) => call[0].graphicConversionUndo === false)).toBe(true);
    expect(source.graphic?.schemaVersion).toBe(1);
    unsubscribe();
  });

  it("opens review without writes and keeps explicit source edits distinct from normalization", async () => {
    const classic: ContentSlideData = {
      type: "content",
      title: "Classic",
      body: "Body",
    };
    const input = serverSlide(classic);
    expect(input.data).toEqual(classic);
    expect(input.contentReview).toMatchObject({
      reason: "surface-layout",
      normalizationBlocked: true,
      sourceData: classic,
      sourceImageId: null,
      candidateData: { graphic: { schemaVersion: 2 } },
      candidateImageId: null,
    });
    const { store, updateSlide, updateSpeakerNote } = setup(input);
    const history = new CommandHistory(createStoreApplier(store));
    const unsubscribe = store.onBusinessChange((change) => history.handle(change));
    const before = store.getSnapshot().slides.slide?.data;
    if (!before) throw new Error("Missing review source");

    await store.flushAll();
    expect(updateSlide).toHaveBeenCalledTimes(0);
    expect(history.undoDepth).toBe(0);
    const reviewDraft = store.getSnapshot().slides.slide;
    if (!reviewDraft) throw new Error("Missing review draft");
    expect(structuralContentSource(reviewDraft)).toEqual({
      data: classic,
      imageId: null,
    });

    store.setSpeakerNote("slide", "Updated note");
    await store.flushAll();
    expect(updateSlide).toHaveBeenCalledTimes(0);
    expect(updateSpeakerNote).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().slides.slide?.data).toBe(before);

    store.setSlideData("slide", { ...classic, body: "Changed" }, null, true, "", null);
    expect(store.getSnapshot().slides.slide?.contentReview).toBeUndefined();
    await store.flushAll();
    expect(updateSlide).toHaveBeenCalledTimes(1);
    expect(updateSlide.mock.calls[0]?.[0].data).toEqual({ ...classic, body: "Changed" });
    unsubscribe();
  });

  it("keeps voluntary legacy conversion available when review has no canonical candidate", async () => {
    const classic: ContentSlideData = {
      type: "content",
      title: "Classic",
      body: "Body",
    };
    const input = serverSlide(classic, "media-1");
    expect(input.contentReview).toMatchObject({
      reason: "image-layout",
      normalizationBlocked: false,
    });
    const { store, updateSlide } = setup(input);
    const converted = convertLegacyContentToGraphic(classic, "media-1", "text-image", {
      createId: (role) => role,
    });

    store.setSlideData("slide", converted.data, null, true, "", converted.imageId);
    expect(store.getSnapshot().slides.slide?.contentReview).toBeUndefined();
    await store.flushAll();
    expect(updateSlide).toHaveBeenCalledTimes(1);
    expect(updateSlide.mock.calls[0]?.[0].data).toMatchObject({
      graphic: { schemaVersion: 1 },
    });
    expect(updateSlide.mock.calls[0]?.[0].imageId).toBe("media-1");
  });
});
