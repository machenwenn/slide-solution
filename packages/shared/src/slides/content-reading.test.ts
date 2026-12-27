import { describe, expect, it } from "vitest";
import classicFixture from "../content-graphic/fixtures/content-classic.json";
import graphicV1TitleFixture from "../content-graphic/fixtures/graphic-v1-title.json";
import graphicV2CompositionFixture from "../content-graphic/fixtures/graphic-v2-composition.json";
import { convertGraphicV1ToV2 } from "../content-graphic/conversion";
import type { GraphicContentV2 } from "../content-graphic/document-v2";
import { graphicPaintOrder } from "../content-graphic/order";
import { createGraphicPreset } from "../content-graphic/presets";
import { validateGraphic, type GraphicContentV1 } from "../content-graphic/schema";
import { contentDataFromGraphic, type ContentSlideData } from "./content";
import { readContentSlide, type ContentSlideReading } from "./content-reading";

const classicData = classicFixture as ContentSlideData;
const v1Fixture = graphicV1TitleFixture as GraphicContentV1;
const v2Fixture = graphicV2CompositionFixture as GraphicContentV2;

function expectReady(result: ContentSlideReading) {
  if (result.status !== "ready") throw new Error(`Expected ready reading, received ${result.status}`);
  return result;
}

function expectReview(result: ContentSlideReading) {
  if (result.status !== "review") throw new Error(`Expected review reading, received ${result.status}`);
  return result;
}

function expectBlocked(result: ContentSlideReading) {
  if (result.status !== "blocked") throw new Error(`Expected blocked reading, received ${result.status}`);
  return result;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

describe("readContentSlide", () => {
  it("reads a valid V2 document without conversion or mutation", () => {
    const data = contentDataFromGraphic(v2Fixture);
    const original = structuredClone(data);
    const result = expectReady(readContentSlide({ slideId: "slide-v2", data, imageId: null }));
    expect(result.source).toBe("v2");
    expect(result.normalized).toBe(false);
    expect(result.data).toBe(data);
    expect(result.graphic).toBe(data.graphic);
    expect(result.graphic).toEqual(v2Fixture);
    expect(result.imageId).toBeNull();
    expect(readContentSlide({ slideId: "slide-v2", data, imageId: null })).toEqual(result);
    expect(data).toEqual(original);
  });

  it("normalizes V1 in memory while preserving identity, geometry and orders", () => {
    const data = contentDataFromGraphic(v1Fixture);
    const original = structuredClone(data);
    const result = expectReady(readContentSlide({ slideId: "slide-v1", data, imageId: null }));
    expect(result.source).toBe("v1");
    expect(result.normalized).toBe(true);
    expect(result.graphic.schemaVersion).toBe(2);
    expect(Object.keys(result.graphic.elements)).toEqual(Object.keys(v1Fixture.elements));
    expect(result.graphic.elementOrder).toEqual(graphicPaintOrder(v1Fixture));
    expect(result.graphic.readingOrder).toEqual(v1Fixture.elementOrder);
    for (const [id, element] of Object.entries(v1Fixture.elements)) {
      expect(result.graphic.elements[id]).toMatchObject({ ...element, rotation: 0 });
    }
    expect(result.data.title).toBe(data.title);
    expect(result.data.body).toBe(data.body);
    expect(data).toEqual(original);
  });

  it("keeps additional V1 text readable while derived-field changes require review", () => {
    const base = createGraphicPreset("title", {
      labels: { title: "Title", subtitle: "Subtitle" },
      createId: (role) => role,
    });
    const template = base.elements.title;
    if (template?.kind !== "text") throw new Error("Missing title template");
    const graphic = validateGraphic({
      ...base,
      elements: {
        ...base.elements,
        extra: {
          ...template,
          id: "extra",
          role: "quote",
          paragraphs: [{ segments: [{ text: "Additional", bold: false, italic: false }] }],
        },
      },
      elementOrder: [...base.elementOrder, "extra"],
    });
    const data = contentDataFromGraphic(graphic);
    const original = structuredClone(data);
    expect(data.body).toBe("Subtitle");
    const result = expectReview(readContentSlide({ slideId: "slide-extra", data, imageId: null }));
    expect(result).toMatchObject({ source: "v1", reason: "derived-fields", data: original, imageId: null });
    expect(result.candidate?.data.body).toBe("Subtitle\nAdditional");
    expect(result.candidate?.graphic.elementOrder).toEqual(["title", "subtitle", "extra"]);
    expect(data).toEqual(original);
  });

  it("moves a concordant V1 image reference into the normalized graphic only", () => {
    const preset = createGraphicPreset("text-image", {
      labels: { title: "Title", text: "Body" },
      createId: (role) => role,
    });
    const image = preset.elements.image;
    if (image?.kind !== "image") throw new Error("Missing image");
    const graphic = validateGraphic({
      ...preset,
      elements: { ...preset.elements, image: { ...image, assetId: "media-1" } },
    });
    const data = contentDataFromGraphic(graphic);
    const original = structuredClone(data);
    const result = expectReady(readContentSlide({ slideId: "slide-media", data, imageId: "media-1" }));
    expect(result.imageId).toBeNull();
    expect(result.graphic.elements.image).toMatchObject({ assetId: "media-1" });
    expect(readContentSlide({ slideId: "slide-media", data })).toMatchObject({ status: "ready" });
    for (const imageId of [null, "media-2"]) {
      expect(expectBlocked(readContentSlide({ slideId: "slide-media", data, imageId }))).toMatchObject({
        source: "v1",
        reason: "media-mismatch",
        imageId,
      });
    }
    expect(data).toEqual(original);
  });

  it("refuses a singular alias on V2 without changing the document", () => {
    const data = contentDataFromGraphic(convertGraphicV1ToV2(v1Fixture));
    const result = expectBlocked(readContentSlide({ slideId: "slide-v2", data, imageId: "media-1" }));
    expect(result).toMatchObject({ source: "v2", reason: "media-mismatch", imageId: "media-1" });
    expect(result.data).toEqual(data);
  });

  it("preserves future and malformed documents with explicit diagnostics", () => {
    const future = {
      ...contentDataFromGraphic(v1Fixture),
      graphic: { schemaVersion: 3, future: { nested: true } },
    };
    expect(expectBlocked(readContentSlide({ slideId: "future", data: future }))).toMatchObject({
      source: "future",
      reason: "unsupported",
      data: future,
    });
    const malformed = {
      ...contentDataFromGraphic(v2Fixture),
      graphic: { ...v2Fixture, readingOrder: [] },
    };
    expect(expectBlocked(readContentSlide({ slideId: "malformed", data: malformed }))).toMatchObject({
      source: "v2",
      reason: "invalid",
      data: malformed,
    });
  });

  it("refuses derived fields that disagree with structured text", () => {
    const data = { ...contentDataFromGraphic(v2Fixture), title: "Different" };
    expect(expectBlocked(readContentSlide({ slideId: "mismatch", data }))).toMatchObject({
      source: "v2",
      reason: "invalid",
    });
  });

  it("simulates classic text with stable IDs and exact multilingual content", () => {
    const original = structuredClone(classicData);
    const first = expectReview(readContentSlide({ slideId: "slide:one", data: classicData }));
    expect(first).toMatchObject({ source: "classic", reason: "surface-layout", imageId: null });
    const candidate = first.candidate;
    if (!candidate) throw new Error("Missing classic candidate");
    expect(candidate.data.title).toBe(classicData.title);
    expect(candidate.data.body).toBe(classicData.body);
    expect(candidate.graphic.schemaVersion).toBe(2);
    expect(Object.keys(candidate.graphic.elements)).toHaveLength(2);
    expect(candidate.graphic.elementOrder).toEqual(candidate.graphic.readingOrder);
    expect(readContentSlide({ slideId: "slide:one", data: classicData })).toEqual(first);
    const other = expectReview(readContentSlide({ slideId: "slide:two", data: classicData }));
    expect(other.candidate?.graphic.elementOrder).not.toEqual(candidate.graphic.elementOrder);
    expect(classicData).toEqual(original);
  });

  it("calls an injected classic ID factory once per logical element", () => {
    const roles: string[] = [];
    const result = expectReview(readContentSlide({
      slideId: "slide-custom",
      data: classicData,
      createId: (role) => {
        roles.push(role);
        return `custom-${role}`;
      },
    }));
    expect(roles).toEqual(["title", "text"]);
    expect(result.candidate?.graphic.elementOrder).toEqual(["custom-title", "custom-text"]);
  });

  it("keeps classic images and unconvertible text unchanged for review", () => {
    const withImage = expectReview(readContentSlide({
      slideId: "slide-image",
      data: classicData,
      imageId: "media-1",
    }));
    expect(withImage).toMatchObject({
      reason: "image-layout",
      imageId: "media-1",
      candidate: null,
      data: classicData,
    });
    const longData: ContentSlideData = {
      type: "content",
      title: "Long",
      body: Array.from({ length: 201 }, (_, index) => `line ${index}`).join("\n"),
    };
    const original = structuredClone(longData);
    const long = expectReview(readContentSlide({ slideId: "slide-long", data: longData }));
    expect(long).toMatchObject({ reason: "conversion-failed", candidate: null, data: original });
    expect(longData).toEqual(original);
  });

  it("does not mutate frozen inputs or accept duplicate generated IDs", () => {
    const frozen = deepFreeze(structuredClone(classicData));
    expect(() => readContentSlide({ slideId: "frozen", data: frozen })).not.toThrow();
    const duplicate = expectReview(readContentSlide({
      slideId: "duplicate",
      data: classicData,
      createId: () => "same-id",
    }));
    expect(duplicate).toMatchObject({ reason: "conversion-failed", candidate: null, data: classicData });
  });

  it("rejects invalid media references instead of exposing a path", () => {
    expect(expectBlocked(readContentSlide({
      slideId: "invalid-media",
      data: classicData,
      imageId: "/private/media.png",
    }))).toMatchObject({ source: "classic", reason: "invalid" });
  });
});
