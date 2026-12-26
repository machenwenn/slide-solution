import { describe, expect, it, vi } from "vitest";
import {
  contentDataFromGraphic,
  contentGraphic,
  convertLegacyContentToGraphic,
  currentGraphic,
  currentGraphicDocument,
  type ContentSlideData,
  type SlideData,
} from "@slide-solution/shared";
import { DeckDraftStore, type DeckDraftMutations } from "./deck-draft-store";
import { CommandHistory, createStoreApplier } from "./editor-commands";
import { patchGraphicTextElement } from "./graphic-editing";
import { removeGraphicImage } from "./graphic-import";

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

  it("undoes and redoes image removal with the exact media identity and properties", async () => {
    const initialData = withAsset("media-1");
    const graphic = currentGraphic(initialData.graphic);
    const image = graphic?.elements.image;
    if (!graphic || image?.kind !== "image") throw new Error("Missing image");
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
      imageId: "media-1",
    });
    const history = new CommandHistory(createStoreApplier(store));
    const unsubscribe = store.onBusinessChange((change) => history.handle(change));
    const slide = store.getSnapshot().slides.slide;
    if (slide?.data.type !== "content") throw new Error("Missing content slide");
    const current = currentGraphic(slide.data.graphic);
    if (!current) throw new Error("Missing current graphic");
    const removed = removeGraphicImage(current, "image");
    store.setSlideData("slide", contentDataFromGraphic(removed), 30, true, undefined, null);
    expect(store.getSnapshot().slides.slide?.imageId).toBeNull();
    await history.undo();
    expect(store.getSnapshot().slides.slide?.imageId).toBe("media-1");
    expect(store.getSnapshot().slides.slide?.data).toEqual(customized);
    await history.redo();
    expect(store.getSnapshot().slides.slide?.imageId).toBeNull();
    expect(store.getSnapshot().slides.slide?.data).toEqual(contentDataFromGraphic(removed));
    unsubscribe();
  });

  it("restores legacy content in one conversion undo and normalizes its duration", async () => {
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
      timerSeconds: null,
      timerText: "",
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
      timerSeconds: null,
      timerText: "",
      speakerNotes: "Private note",
      imageId: null,
    });
    expect(history.undoDepth).toBe(1);
    await store.flushAll();
    expect(updateSlide).toHaveBeenCalledTimes(3);
    expect(updateSlide.mock.calls[2]?.[0].graphicConversionUndo).toBe(false);
    unsubscribe();
  });

  it("groups graphic typing by object and field instead of the root graphic property", async () => {
    const { store } = setup();
    const history = new CommandHistory(createStoreApplier(store));
    const unsubscribe = store.onBusinessChange((change) => history.handle(change));
    const edit = (elementId: "title" | "text", text: string) => {
      const data = store.getSnapshot().slides.slide?.data as ContentSlideData;
      const graphic = currentGraphic(data.graphic);
      if (!graphic) throw new Error("Missing current graphic");
      const next = patchGraphicTextElement(graphic, elementId, { text });
      store.setSlideData(
        "slide",
        contentDataFromGraphic(next),
        30,
        true,
        undefined,
        "media-1",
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
    const graphic = currentGraphic(data.graphic);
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
      const graphic = currentGraphic(data.graphic);
      if (!graphic) throw new Error("Missing current graphic");
      store.setSlideData(
        "slide",
        contentDataFromGraphic(patchGraphicTextElement(graphic, "title", { text })),
        30,
        true,
        undefined,
        "media-1",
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
    expect(currentGraphic(data.graphic)?.elements.title).toMatchObject({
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

  it("undoes and redoes V1 to V2 conversion with exact IDs and media aliases", async () => {
    const initialData = withAsset("media-1");
    const { store, updateSlide } = setup({
      data: initialData,
      timerSeconds: 45,
      speakerNotes: "Private note",
      imageId: "media-1",
    });
    const history = new CommandHistory(createStoreApplier(store));
    const unsubscribe = store.onBusinessChange((change) => history.handle(change));
    const current = currentGraphic(initialData.graphic);
    if (!current) throw new Error("Missing V1 fixture");
    const converted = contentGraphic.convertGraphicV1ToV2(current);
    const convertedData = contentDataFromGraphic(converted);

    history.closeGroup();
    store.setSlideData("slide", convertedData, null, true, "", null, ["graphic:conversion"]);
    history.closeGroup();
    await store.flushAll();
    expect(updateSlide.mock.calls[0]?.[0]).toMatchObject({
      data: convertedData,
      imageId: null,
      graphicConversionUndo: false,
    });

    await history.undo();
    await store.flushAll();
    expect(store.getSnapshot().slides.slide).toMatchObject({
      data: initialData,
      imageId: "media-1",
      speakerNotes: "Private note",
      timerSeconds: null,
    });
    expect(updateSlide.mock.calls[1]?.[0]).toMatchObject({
      data: initialData,
      imageId: "media-1",
      graphicConversionUndo: true,
    });

    await history.redo();
    await store.flushAll();
    expect(store.getSnapshot().slides.slide).toMatchObject({
      data: convertedData,
      imageId: null,
      speakerNotes: "Private note",
    });
    expect(updateSlide.mock.calls[2]?.[0]).toMatchObject({
      data: convertedData,
      imageId: null,
      graphicConversionUndo: false,
    });
    expect(Object.keys(converted.elements)).toEqual(Object.keys(current.elements));
    unsubscribe();
  });
});
