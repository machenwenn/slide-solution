import { describe, expect, it } from "vitest";
import {
  contentDataFromGraphic,
  contentGraphic,
  type ContentSlideData,
  type SlideData,
} from "@slide-solution/shared";
import {
  assertGraphicDataWritable,
  assertGraphicLaunchReadable,
  assertGraphicLaunchReady,
  assertGraphicTransitionWritable,
  contentWritesEnabled,
  mediaWritesEnabled,
} from "./graphic-writes";

const graphic = contentGraphic.createGraphicPreset("title", {
  labels: { title: "Title", subtitle: "Subtitle" },
  createId: (role) => role,
});
const current = contentDataFromGraphic(graphic);
const legacy: ContentSlideData = { type: "content", title: "Legacy", body: "Body" };
const emptyTextImage = contentDataFromGraphic(contentGraphic.createGraphicPreset("text-image", {
  labels: { title: "Title", text: "Body" },
  createId: (role) => role,
}));
const textImage = contentGraphic.createGraphicPreset("text-image", {
  labels: { title: "Title", text: "Body" },
  createId: (role) => role,
});
const image = textImage.elements.image;
if (image?.kind !== "image") throw new Error("Missing image fixture");
const textImageGraphic = contentGraphic.validateGraphic({
  ...textImage,
  elements: { ...textImage.elements, image: { ...image, assetId: "media-1" } },
});
const textImageWithMedia = contentDataFromGraphic(textImageGraphic);
const future = { ...current, graphic: { schemaVersion: 3, future: true } } as SlideData;
const version2 = contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(graphic)) as SlideData;
const version2WithMedia = contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(
  textImageGraphic,
)) as SlideData;

function derivedReviewV1(): ContentSlideData {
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

const derivedReview = derivedReviewV1();
const derivedCandidate = contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(
  contentGraphic.validateGraphic(derivedReview.graphic),
)) as SlideData;
const contentEnvironment = {
  NODE_ENV: "test" as const,
  CONTENT_WRITES_ENABLED: "true",
};
const mediaEnvironment = {
  ...contentEnvironment,
  MEDIA_API_ENABLED: "true",
  MEDIA_STORAGE_PERSISTENT: "true",
  MEDIA_STORAGE_DIR: "/tmp/media",
};

function errorCode(operation: () => void): unknown {
  try {
    operation();
    return null;
  } catch (error) {
    return (error as { code?: unknown }).code;
  }
}

describe("content write activation", () => {
  it("requires the explicit Content capability", () => {
    expect(contentWritesEnabled({ NODE_ENV: "test" })).toBe(false);
    expect(contentWritesEnabled({ NODE_ENV: "test", CONTENT_WRITES_ENABLED: "false" })).toBe(false);
    expect(contentWritesEnabled(contentEnvironment)).toBe(true);
  });

  it("requires Content and persistent media activation for media writes", () => {
    expect(mediaWritesEnabled({ NODE_ENV: "test" })).toBe(false);
    expect(mediaWritesEnabled(mediaEnvironment)).toBe(true);
    expect(mediaWritesEnabled({
      ...mediaEnvironment,
      CONTENT_WRITES_ENABLED: "false",
    })).toBe(false);
    expect(mediaWritesEnabled({
      ...mediaEnvironment,
      MEDIA_STORAGE_PERSISTENT: "false",
    })).toBe(false);
    expect(mediaWritesEnabled({
      ...mediaEnvironment,
      MEDIA_STORAGE_DIR: "relative/media",
    })).toBe(false);
  });

  it("accepts active canonical V2 writes and refuses classic and V1 authoring", () => {
    expect(errorCode(() => assertGraphicDataWritable(legacy, true, true))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicDataWritable(current, true, true))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicDataWritable(current, false, true))).toBe("FORBIDDEN");
    expect(() => assertGraphicDataWritable(version2, true, false)).not.toThrow();
    expect(errorCode(() => assertGraphicDataWritable(future, true, true))).toBe("BAD_REQUEST");
  });

  it("permits historical restoration without reopening active V1 or classic authoring", () => {
    expect(() => assertGraphicDataWritable(legacy, true, true, true)).not.toThrow();
    expect(() => assertGraphicDataWritable(current, true, true, true)).not.toThrow();
    expect(errorCode(() => assertGraphicDataWritable(current, true, false, true))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicDataWritable(legacy, false, true, true))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicDataWritable(future, true, true, true))).toBe("BAD_REQUEST");
  });

  it("keeps classic and review sources read-only across update transitions", () => {
    const source = { slideId: "slide", imageId: null };
    expect(errorCode(() => assertGraphicTransitionWritable(legacy, legacy, true, true))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicTransitionWritable(
      legacy,
      version2,
      true,
      true,
      source,
    ))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicTransitionWritable(
      derivedReview,
      derivedReview,
      true,
      true,
      source,
    ))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicTransitionWritable(
      derivedReview,
      derivedCandidate,
      true,
      true,
      source,
    ))).toBe("FORBIDDEN");
  });

  it("allows only ready V1 normalization to V2 with source media checks", () => {
    const source = { slideId: "slide", imageId: null };
    expect(() => assertGraphicTransitionWritable(
      current,
      version2,
      true,
      true,
      source,
    )).not.toThrow();
    expect(errorCode(() => assertGraphicTransitionWritable(
      current,
      version2,
      true,
      false,
      source,
    ))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicTransitionWritable(current, current, true, true))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicTransitionWritable(current, legacy, true, true))).toBe("BAD_REQUEST");
  });

  it("never rewrites a future graphic or restores V2 history to an older format", () => {
    expect(errorCode(() => assertGraphicTransitionWritable(version2, current, true, true))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicTransitionWritable(version2, legacy, true, true))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicTransitionWritable(future, future, true, true))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicTransitionWritable(future, legacy, true, true))).toBe("BAD_REQUEST");
  });

  it("preserves current reading but refuses to present a future format", () => {
    expect(() => assertGraphicLaunchReadable(current)).not.toThrow();
    expect(errorCode(() => assertGraphicLaunchReadable(future))).toBe("BAD_REQUEST");
  });

  it("allows an empty launch image but refuses mismatched media identity", () => {
    expect(() => assertGraphicLaunchReady(current, null)).not.toThrow();
    expect(() => assertGraphicLaunchReady(emptyTextImage, null)).not.toThrow();
    expect(errorCode(() => assertGraphicLaunchReady(textImageWithMedia, null))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicLaunchReady(textImageWithMedia, "media-2"))).toBe("BAD_REQUEST");
    expect(() => assertGraphicLaunchReady(textImageWithMedia, "media-1")).not.toThrow();
    expect(errorCode(() => assertGraphicLaunchReady(future, null))).toBe("BAD_REQUEST");
  });

  it("separates text-only Content writes from media activation", () => {
    expect(() => assertGraphicDataWritable(version2, true, false)).not.toThrow();
    expect(errorCode(() => assertGraphicDataWritable(version2WithMedia, true, false))).toBe("FORBIDDEN");
    expect(() => assertGraphicDataWritable(version2WithMedia, true, true)).not.toThrow();
  });

  it("keeps Content read-only authoritative over media availability", () => {
    expect(errorCode(() => assertGraphicDataWritable(version2, false, true))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicDataWritable(version2WithMedia, false, true))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicTransitionWritable(version2, version2, false, true))).toBe("FORBIDDEN");
  });

  it("preserves V2 history guards and media checks during transitions", () => {
    expect(errorCode(() => assertGraphicTransitionWritable(
      version2WithMedia,
      version2WithMedia,
      true,
      false,
    ))).toBe("FORBIDDEN");
    expect(() => assertGraphicTransitionWritable(version2WithMedia, version2WithMedia, true, true)).not.toThrow();
    expect(() => assertGraphicTransitionWritable(version2, version2, true, false)).not.toThrow();
    expect(() => assertGraphicLaunchReadable(version2)).not.toThrow();
    expect(() => assertGraphicLaunchReady(version2, null)).not.toThrow();
    expect(errorCode(() => assertGraphicLaunchReady(version2, "media-1"))).toBe("BAD_REQUEST");
  });
});
