import { describe, expect, it, vi } from "vitest";
import {
  contentDataFromGraphic,
  contentGraphic,
  convertLegacyContentToGraphic,
  type ContentSlideData,
  type SlideData,
} from "@slide-solution/shared";
import { DeckDraftStore, type DeckDraftMutations } from "./deck-draft-store";
import { CommandHistory, createStoreApplier } from "./editor-commands";

const initial = contentGraphic.createGraphicPreset("text-image", {
  labels: { title: "Title", text: "Body" },
  createId: (role) => role,
});

function withAsset(assetId: string): ContentSlideData {
  const image = initial.elements.image;
  if (image?.kind !== "image") throw new Error("Missing image");
  return contentDataFromGraphic(contentGraphic.validateGraphic({
    ...initial,
    elements: { ...initial.elements, image: { ...image, assetId } },
  }));
}

function setup(initialSlide?: {
  data: SlideData;
  timerSeconds: number | null;
  speakerNotes: string | null;
  imageId: string | null;
}) {
  const updateSlide = vi.fn((input: {
    data: SlideData;
    timerSeconds: number | null;
    imageId?: string | null;
    graphicConversionUndo?: boolean;
    version: number;
  }) => Promise.resolve({
    data: input.data,
    timerSeconds: input.timerSeconds,
    imageId: input.imageId ?? null,
    version: input.version + 1,
  }));
  const mutations: DeckDraftMutations = {
    updateSlide,
    updateSpeakerNote: (input) => Promise.resolve({ version: input.version + 1, speakerNotes: input.note }),
    renameDeck: (input) => Promise.resolve({ version: input.version + 1, title: input.title }),
  };
  const store = new DeckDraftStore({
    deckId: "deck",
    title: "Deck",
    titleVersion: 0,
    slides: [{
      id: "slide",
      version: 0,
      ...(initialSlide ?? {
        data: withAsset("media-1"),
        timerSeconds: 30,
        speakerNotes: null,
        imageId: "media-1",
      }),
    }],
    mutations,
    debounceMs: 10_000,
  });
  return { store, updateSlide };
}

describe("graphic draft persistence", () => {
  it("saves data and image id in one mutation", async () => {
    const { store, updateSlide } = setup();
    store.setSlideData("slide", withAsset("media-2"), 30, true, undefined, "media-2");
    expect(store.getSnapshot().slides.slide?.imageId).toBe("media-2");
    await expect(store.flushAll()).resolves.toEqual({ ok: true, firstProblemSlideId: null });
    expect(updateSlide).toHaveBeenCalledTimes(1);
    expect(updateSlide.mock.calls[0]?.[0]).toMatchObject({
      data: withAsset("media-2"),
      imageId: "media-2",
    });
  });

  it("undoes and redoes graphic and image identity as one command", async () => {
    const { store, updateSlide } = setup();
    const history = new CommandHistory(createStoreApplier(store));
    const unsubscribe = store.onBusinessChange((change) => history.handle(change));
    store.setSlideData("slide", withAsset("media-2"), 30, true, undefined, "media-2");
    expect(history.undoDepth).toBe(1);
    await history.undo();
    expect(store.getSnapshot().slides.slide?.imageId).toBe("media-1");
    expect(store.getSnapshot().slides.slide?.data).toEqual(withAsset("media-1"));
    await history.redo();
    expect(store.getSnapshot().slides.slide?.imageId).toBe("media-2");
    expect(store.getSnapshot().slides.slide?.data).toEqual(withAsset("media-2"));
    await store.flushAll();
    expect(updateSlide).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("restores the exact legacy representation in one conversion undo", async () => {
    const legacy: ContentSlideData = {
      type: "content",
      title: "Exact legacy title",
      body: "First line\nSecond line é和 😀",
    };
    const { store, updateSlide } = setup({
      data: legacy,
      timerSeconds: 45,
      speakerNotes: "Private note",
      imageId: null,
    });
    const history = new CommandHistory(createStoreApplier(store));
    const unsubscribe = store.onBusinessChange((change) => history.handle(change));
    const converted = convertLegacyContentToGraphic(legacy, null, "quote", {
      createId: (role) => `converted-${role}`,
    });
    history.closeGroup();
    store.setSlideData("slide", converted.data, 45, true, "45", null);
    history.closeGroup();
    expect(history.undoDepth).toBe(1);
    expect(store.getSnapshot().slides.slide?.speakerNotes).toBe("Private note");
    await store.flushAll();
    expect(updateSlide).toHaveBeenCalledTimes(1);
    expect(updateSlide.mock.calls[0]?.[0].graphicConversionUndo).toBe(false);

    await history.undo();
    expect(store.getSnapshot().slides.slide).toMatchObject({
      data: legacy,
      timerSeconds: 45,
      timerText: "45",
      speakerNotes: "Private note",
      imageId: null,
    });
    expect(history.redoDepth).toBe(1);
    await store.flushAll();
    expect(updateSlide).toHaveBeenCalledTimes(2);
    expect(updateSlide.mock.calls[1]?.[0]).toMatchObject({
      data: legacy,
      graphicConversionUndo: true,
    });

    await history.redo();
    expect(store.getSnapshot().slides.slide).toMatchObject({
      data: converted.data,
      timerSeconds: 45,
      timerText: "45",
      speakerNotes: "Private note",
      imageId: null,
    });
    expect(history.undoDepth).toBe(1);
    await store.flushAll();
    expect(updateSlide).toHaveBeenCalledTimes(3);
    expect(updateSlide.mock.calls[2]?.[0].graphicConversionUndo).toBe(false);
    unsubscribe();
  });
});
