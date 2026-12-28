import {
  contentDataFromGraphic,
  contentGraphic,
  type ContentSlideData,
} from "@slide-solution/shared";
import { describe, expect, it } from "vitest";
import {
  contentReviewMessageKey,
  projectContentDraft,
} from "./content-draft";

const classic: ContentSlideData = {
  type: "content",
  title: "Classic title",
  body: "First line\nSecond line é和 😀",
};

function v1WithExtraText(): ContentSlideData {
  const base = contentGraphic.createGraphicPreset("title", {
    labels: { title: "Title", subtitle: "Subtitle" },
    createId: (role) => role,
  });
  const template = base.elements.title;
  if (template?.kind !== "text") throw new Error("Missing title template");
  return contentDataFromGraphic(contentGraphic.validateGraphic({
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
  }));
}

describe("projectContentDraft", () => {
  it("preserves a valid canonical document by identity", () => {
    const graphic = contentGraphic.convertGraphicV1ToV2(contentGraphic.createGraphicPreset("title", {
      labels: { title: "Title", subtitle: "Subtitle" },
      createId: (role) => role,
    }));
    const data = contentDataFromGraphic(graphic);
    const projection = projectContentDraft("slide", data, null);
    expect(projection.data).toBe(data);
    expect(projection.imageId).toBeNull();
    expect(projection.review).toBeUndefined();
    expect(projection.sourceMediaWritesRequired).toBeUndefined();
  });

  it("normalizes ready V1 in memory without mutating the source", () => {
    const data = contentDataFromGraphic(contentGraphic.createGraphicPreset("title", {
      labels: { title: "Title", subtitle: "Subtitle" },
      createId: (role) => role,
    }));
    const original = structuredClone(data);
    const first = projectContentDraft("slide", data, null);
    const second = projectContentDraft("slide", data, null);
    expect(first.data).toMatchObject({ graphic: { schemaVersion: 2 } });
    expect(first.imageId).toBeNull();
    expect(first.review).toBeUndefined();
    expect(first.sourceMediaWritesRequired).toBe(true);
    expect(second).toEqual(first);
    expect(data).toEqual(original);
  });

  it("moves a ready V1 singular media alias into the canonical graphic", () => {
    const preset = contentGraphic.createGraphicPreset("text-image", {
      labels: { title: "Title", text: "Body" },
      createId: (role) => role,
    });
    const image = preset.elements.image;
    if (image?.kind !== "image") throw new Error("Missing image");
    const data = contentDataFromGraphic(contentGraphic.validateGraphic({
      ...preset,
      elements: { ...preset.elements, image: { ...image, assetId: "media-1" } },
    }));
    const projection = projectContentDraft("slide", data, "media-1");
    expect(projection.imageId).toBeNull();
    expect(projection.data).toMatchObject({
      graphic: { schemaVersion: 2, elements: { image: { assetId: "media-1" } } },
    });
  });

  it("opens a classic candidate as blocked review while retaining its raw source", () => {
    const original = structuredClone(classic);
    const first = projectContentDraft("slide:one", classic, null);
    const second = projectContentDraft("slide:one", classic, null);
    expect(first.data).toEqual(classic);
    expect(first.review).toMatchObject({
      reason: "surface-layout",
      normalizationBlocked: true,
      sourceData: classic,
      sourceImageId: null,
      candidateData: {
        title: classic.title,
        body: classic.body,
        graphic: { schemaVersion: 2 },
      },
      candidateImageId: null,
    });
    expect(second).toEqual(first);
    expect(classic).toEqual(original);
  });

  it("keeps a classic image on its explicit review path without a candidate", () => {
    const projection = projectContentDraft("slide", classic, "media-1");
    expect(projection.data).toEqual(classic);
    expect(projection.imageId).toBe("media-1");
    expect(projection.review).toMatchObject({
      reason: "image-layout",
      normalizationBlocked: false,
      sourceData: classic,
      sourceImageId: "media-1",
    });
  });

  it("opens a derived-fields candidate as blocked review", () => {
    const data = v1WithExtraText();
    const projection = projectContentDraft("slide", data, null);
    expect(projection.data).toEqual(data);
    expect(projection.review).toMatchObject({
      reason: "derived-fields",
      normalizationBlocked: true,
      sourceData: data,
      sourceImageId: null,
      candidateData: {
        body: "Subtitle\nAdditional",
        graphic: { schemaVersion: 2 },
      },
      candidateImageId: null,
    });
  });

  it("maps every review reason to a localized diagnostic", () => {
    expect(contentReviewMessageKey("surface-layout")).toBe("editor.content_review_surface_layout");
    expect(contentReviewMessageKey("image-layout")).toBe("editor.content_review_image_layout");
    expect(contentReviewMessageKey("conversion-failed")).toBe("editor.content_review_conversion_failed");
    expect(contentReviewMessageKey("derived-fields")).toBe("editor.content_review_derived_fields");
  });
});
