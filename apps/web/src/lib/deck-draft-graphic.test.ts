import { describe, expect, it, vi } from "vitest";
import {
  contentDataFromGraphic,
  contentGraphic,
  currentGraphicDocument,
  type ContentSlideData,
  type SlideData,
} from "@slide-solution/shared";
import { DeckDraftStore, type DeckDraftMutations } from "./deck-draft-store";
import { CommandHistory, createStoreApplier } from "./editor-commands";
import { patchGraphicTextElement } from "./graphic-editing";
import { removeGraphicImage } from "./graphic-import";

const initial = contentGraphic.createGraphicV2("text-image", {
  labels: { title: "Title", text: "Body" },
  createId: (role) => role,
});

function withAsset(assetId: string): ContentSlideData {
  const image = initial.elements.image;
  if (image?.kind !== "image") throw new Error("Missing image");
  return contentDataFromGraphic(contentGraphic.graphicContentV2Schema.parse({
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
        imageId: null,
      }),
    }],
    mutations,
    debounceMs: 10_000,
  });
  return { store, updateSlide };
}

describe("graphic draft persistence", () => {
  it("saves data with null singular image id in one mutation", async () => {
    const { store, updateSlide } = setup();
    store.setSlideData("slide", withAsset("media-2"), 30, true, undefined, null);
    expect(store.getSnapshot().slides.slide?.imageId).toBeNull();
    await expect(store.flushAll()).resolves.toEqual({ ok: true, firstProblemSlideId: null });
    expect(updateSlide).toHaveBeenCalledTimes(1);
    expect(updateSlide.mock.calls[0]?.[0]).toMatchObject({
      data: withAsset("media-2"),
      imageId: null,
    });
  });

  it("undoes and redoes graphic media identity as one command", async () => {
    const { store, updateSlide } = setup();
    const history = new CommandHistory(createStoreApplier(store));
    const unsubscribe = store.onBusinessChange((change) => history.handle(change));
    store.setSlideData("slide", withAsset("media-2"), 30, true, undefined, null);
    expect(history.undoDepth).toBe(1);
    await history.undo();
    expect(store.getSnapshot().slides.slide?.imageId).toBeNull();
    expect(store.getSnapshot().slides.slide?.data).toEqual(withAsset("media-1"));
    await history.redo();
    expect(store.getSnapshot().slides.slide?.imageId).toBeNull();
    expect(store.getSnapshot().slides.slide?.data).toEqual(withAsset("media-2"));
    await store.flushAll();
    expect(updateSlide).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("undoes and redoes image removal with the exact media identity and properties", async () => {
    const initialData = withAsset("media-1");
    const graphic = currentGraphicDocument(initialData.graphic);
    const image = graphic?.schemaVersion === 2 ? graphic.elements.image : undefined;
    if (!graphic || graphic.schemaVersion !== 2 || image?.kind !== "image") throw new Error("Missing image");
    const customized = contentDataFromGraphic({
      ...graphic,
      elements: {
        ...graphic.elements,
        image: { ...image, alt: "Keep me", fit: "cover", focal: { x: 0.2, y: 0.8 } },
      },
    });
    const { store } = setup({
      data: customized,
      timerSeconds: 30,
      speakerNotes: null,
      imageId: null,
    });
    const history = new CommandHistory(createStoreApplier(store));
    const unsubscribe = store.onBusinessChange((change) => history.handle(change));
    const slide = store.getSnapshot().slides.slide;
    if (slide?.data.type !== "content") throw new Error("Missing content slide");
    const current = currentGraphicDocument(slide.data.graphic);
    if (!current || current.schemaVersion !== 2) throw new Error("Missing current graphic");
    const removed = removeGraphicImage(current, "image");
    store.setSlideData("slide", contentDataFromGraphic(removed), 30, true, undefined, null);
    expect(store.getSnapshot().slides.slide?.imageId).toBeNull();
    await history.undo();
    expect(store.getSnapshot().slides.slide?.imageId).toBeNull();
    expect(store.getSnapshot().slides.slide?.data).toEqual(customized);
    await history.redo();
    expect(store.getSnapshot().slides.slide?.imageId).toBeNull();
    expect(store.getSnapshot().slides.slide?.data).toEqual(contentDataFromGraphic(removed));
    unsubscribe();
  });

  it("groups graphic typing by object and field instead of the root graphic property", async () => {
    const { store } = setup();
    const history = new CommandHistory(createStoreApplier(store));
    const unsubscribe = store.onBusinessChange((change) => history.handle(change));
    const edit = (elementId: "title" | "text", text: string) => {
      const data = store.getSnapshot().slides.slide?.data as ContentSlideData;
      const graphic = currentGraphicDocument(data.graphic);
      if (!graphic || graphic.schemaVersion !== 2) throw new Error("Missing current graphic");
      const next = patchGraphicTextElement(graphic, elementId, { text });
      store.setSlideData(
        "slide",
        contentDataFromGraphic(next),
        30,
        true,
        undefined,
        null,
        [`graphic:${elementId}:text`],
      );
    };
    edit("title", "A");
    edit("title", "Ab");
    expect(history.undoDepth).toBe(1);
    edit("text", "Updated body");
    expect(history.undoDepth).toBe(2);
    history.closeGroup();
    edit("title", "Final");
    expect(history.undoDepth).toBe(3);
    await history.undo();
    const data = store.getSnapshot().slides.slide?.data as ContentSlideData;
    const graphic = currentGraphicDocument(data.graphic);
    expect(graphic?.elements.title).toMatchObject({
      paragraphs: [{ segments: [{ text: "Ab" }] }],
    });
    expect(graphic?.elements.text).toMatchObject({
      paragraphs: [{ segments: [{ text: "Updated body" }] }],
    });
    unsubscribe();
  });

  it("keeps an IME composition in one graphic object field action", async () => {
    const { store } = setup();
    const history = new CommandHistory(createStoreApplier(store));
    const unsubscribe = store.onBusinessChange((change) => history.handle(change));
    const edit = (text: string) => {
      const data = store.getSnapshot().slides.slide?.data as ContentSlideData;
      const graphic = currentGraphicDocument(data.graphic);
      if (!graphic || graphic.schemaVersion !== 2) throw new Error("Missing current graphic");
      store.setSlideData(
        "slide",
        contentDataFromGraphic(patchGraphicTextElement(graphic, "title", { text })),
        30,
        true,
        undefined,
        null,
        ["graphic:title:text"],
      );
    };
    history.suspend();
    edit("你");
    edit("你好");
    edit("你好世界");
    history.resume();
    expect(history.undoDepth).toBe(1);
    await history.undo();
    const data = store.getSnapshot().slides.slide?.data as ContentSlideData;
    expect(currentGraphicDocument(data.graphic)?.elements.title).toMatchObject({
      paragraphs: [{ segments: [{ text: "Title" }] }],
    });
    expect(history.redoDepth).toBe(1);
    unsubscribe();
  });

  it("keeps version 2 creation separate from one IME text action", async () => {
    const blankGraphic = contentGraphic.createEmptyGraphicV2();
    const blank = contentDataFromGraphic(blankGraphic);
    const { store } = setup({
      data: blank,
      timerSeconds: null,
      speakerNotes: null,
      imageId: null,
    });
    const history = new CommandHistory(createStoreApplier(store));
    const unsubscribe = store.onBusinessChange((change) => history.handle(change));
    const created = contentGraphic.insertGraphicText(blankGraphic, "text-new");
    store.setSlideData(
      "slide",
      contentDataFromGraphic(created.graphic),
      null,
      true,
      "",
      null,
      ["graphic:text-new:create"],
    );
    history.closeGroup();
    const edit = (text: string) => {
      const data = store.getSnapshot().slides.slide?.data as ContentSlideData;
      const graphic = currentGraphicDocument(data.graphic);
      if (graphic?.schemaVersion !== 2) throw new Error("Missing version 2 graphic");
      store.setSlideData(
        "slide",
        contentDataFromGraphic(patchGraphicTextElement(graphic, "text-new", { text })),
        null,
        true,
        "",
        null,
        ["graphic:text-new:text"],
      );
    };
    history.suspend();
    edit("你");
    edit("你好");
    edit("你好世界");
    history.resume();
    expect(history.undoDepth).toBe(2);

    await history.undo();
    let data = store.getSnapshot().slides.slide?.data as ContentSlideData;
    expect(currentGraphicDocument(data.graphic)?.elements["text-new"]).toMatchObject({
      paragraphs: [{ segments: [] }],
    });
    await history.undo();
    expect(store.getSnapshot().slides.slide?.data).toEqual(blank);
    await history.redo();
    await history.redo();
    data = store.getSnapshot().slides.slide?.data as ContentSlideData;
    expect(currentGraphicDocument(data.graphic)?.elements["text-new"]).toMatchObject({
      id: "text-new",
      paragraphs: [{ segments: [{ text: "你好世界", bold: false, italic: false }] }],
    });
    unsubscribe();
  });

});
