import { describe, expect, it } from "vitest";
import {
  contentDataFromGraphic,
  contentGraphic,
  convertLegacyContentToGraphic,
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
const textImageWithMedia = convertLegacyContentToGraphic(legacy, "media-1", "text-image", {
  createId: (role) => role,
}).data;
const future = { ...current, graphic: { schemaVersion: 3, future: true } } as SlideData;
const version2 = contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(graphic)) as SlideData;
const version2WithMedia = contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(
  contentGraphic.validateGraphic(textImageWithMedia.graphic),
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

  it("keeps transient classic writes separate from canonical graphic writes", () => {
    expect(() => assertGraphicDataWritable(legacy, false, false)).not.toThrow();
    expect(errorCode(() => assertGraphicDataWritable(current, false, true))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicDataWritable(current, true, false))).toBe("FORBIDDEN");
    expect(() => assertGraphicDataWritable(current, true, true)).not.toThrow();
    expect(() => assertGraphicDataWritable(version2, true, false)).not.toThrow();
  });

  it("never rewrites a future graphic or strips an existing graphic", () => {
    expect(errorCode(() => assertGraphicDataWritable(future, true, true))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicTransitionWritable(current, legacy, true, false, true))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicTransitionWritable(future, future, true, false, true))).toBe("BAD_REQUEST");
    expect(() => assertGraphicTransitionWritable(legacy, legacy, false, false, false)).not.toThrow();
  });

  it("allows only an explicit activated conversion undo to restore legacy content", () => {
    expect(errorCode(() => assertGraphicTransitionWritable(current, legacy, true, false, true))).toBe("BAD_REQUEST");
    expect(() => assertGraphicTransitionWritable(current, legacy, true, true, true)).not.toThrow();
    expect(errorCode(() => assertGraphicTransitionWritable(current, legacy, false, true, true))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicTransitionWritable(future, legacy, true, true, true))).toBe("BAD_REQUEST");
    expect(() => assertGraphicTransitionWritable(version2, current, true, true, true)).not.toThrow();
    expect(errorCode(() => assertGraphicTransitionWritable(version2, legacy, true, true, true))).toBe("BAD_REQUEST");
  });

  it("refuses automatic V2 normalization for review sources only", () => {
    const source = { slideId: "slide", imageId: null };
    expect(errorCode(() => assertGraphicTransitionWritable(
      legacy,
      version2,
      true,
      false,
      true,
      source,
    ))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicTransitionWritable(
      derivedReview,
      derivedCandidate,
      true,
      false,
      true,
      source,
    ))).toBe("FORBIDDEN");
    expect(() => assertGraphicTransitionWritable(
      legacy,
      current,
      true,
      false,
      true,
      source,
    )).not.toThrow();
    expect(() => assertGraphicTransitionWritable(
      derivedReview,
      derivedReview,
      true,
      false,
      true,
      source,
    )).not.toThrow();
    expect(() => assertGraphicTransitionWritable(
      current,
      version2,
      true,
      false,
      true,
      source,
    )).not.toThrow();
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
    expect(errorCode(() => assertGraphicDataWritable(current, true, false))).toBe("FORBIDDEN");
  });

  it("keeps Content read-only authoritative over media availability", () => {
    expect(errorCode(() => assertGraphicDataWritable(version2, false, true))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicDataWritable(version2WithMedia, false, true))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicTransitionWritable(version2, version2, false, false, true))).toBe("FORBIDDEN");
  });

  it("preserves V2 history guards and media checks during transitions", () => {
    expect(errorCode(() => assertGraphicTransitionWritable(version2, current, true, false, true))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicTransitionWritable(version2WithMedia, version2WithMedia, true, false, false))).toBe("FORBIDDEN");
    expect(() => assertGraphicTransitionWritable(version2WithMedia, version2WithMedia, true, false, true)).not.toThrow();
    expect(() => assertGraphicTransitionWritable(version2, version2, true, false, false)).not.toThrow();
    expect(() => assertGraphicLaunchReadable(version2)).not.toThrow();
    expect(() => assertGraphicLaunchReady(version2, null)).not.toThrow();
    expect(errorCode(() => assertGraphicLaunchReady(version2, "media-1"))).toBe("BAD_REQUEST");
  });
});
