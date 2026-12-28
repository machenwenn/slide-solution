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
  contentGraphicV2WritesEnabled,
  contentWritesEnabled,
  graphicWritesEnabled,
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
const version2Environment = {
  NODE_ENV: "test" as const,
  GRAPHIC_WRITES_ENABLED: "true",
  MEDIA_API_ENABLED: "true",
  MEDIA_STORAGE_PERSISTENT: "true",
  MEDIA_STORAGE_DIR: "/tmp/media",
  CONTENT_GRAPHIC_V2_WRITES_ENABLED: "true",
};

function errorCode(operation: () => void): unknown {
  try {
    operation();
    return null;
  } catch (error) {
    return (error as { code?: unknown }).code;
  }
}

describe("graphic write activation", () => {
  it("requires explicit graphic and persistent media activation", () => {
    expect(graphicWritesEnabled({ NODE_ENV: "test" })).toBe(false);
    expect(graphicWritesEnabled({
      NODE_ENV: "test",
      GRAPHIC_WRITES_ENABLED: "true",
      MEDIA_API_ENABLED: "true",
      MEDIA_STORAGE_PERSISTENT: "true",
      MEDIA_STORAGE_DIR: "/tmp/media",
    })).toBe(true);
    expect(graphicWritesEnabled({
      NODE_ENV: "test",
      GRAPHIC_WRITES_ENABLED: "true",
      MEDIA_API_ENABLED: "true",
      MEDIA_STORAGE_PERSISTENT: "false",
      MEDIA_STORAGE_DIR: "/tmp/media",
    })).toBe(false);
    expect(graphicWritesEnabled({
      NODE_ENV: "test",
      GRAPHIC_WRITES_ENABLED: "true",
      MEDIA_API_ENABLED: "true",
      MEDIA_STORAGE_PERSISTENT: "true",
      MEDIA_STORAGE_DIR: "relative/media",
    })).toBe(false);
  });

  it("keeps legacy writes available while graphic writes are disabled", () => {
    expect(() => assertGraphicDataWritable(legacy, false)).not.toThrow();
    expect(errorCode(() => assertGraphicDataWritable(current, false))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicDataWritable(current, true, undefined, false))).toBe("FORBIDDEN");
    expect(() => assertGraphicDataWritable(current, true, undefined, true)).not.toThrow();
  });

  it("never rewrites a future graphic or strips an existing graphic", () => {
    expect(errorCode(() => assertGraphicDataWritable(future, true))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicTransitionWritable(current, legacy, true))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicTransitionWritable(future, future, true))).toBe("BAD_REQUEST");
    expect(() => assertGraphicTransitionWritable(legacy, legacy, false)).not.toThrow();
  });

  it("allows only an explicit activated conversion undo to restore legacy content", () => {
    expect(errorCode(() => assertGraphicTransitionWritable(current, legacy, true))).toBe("BAD_REQUEST");
    expect(() => assertGraphicTransitionWritable(current, legacy, true, true, undefined, true)).not.toThrow();
    expect(errorCode(() => assertGraphicTransitionWritable(current, legacy, false, true))).toBe("FORBIDDEN");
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

  it("separates V2 content writes from media activation", () => {
    expect(contentWritesEnabled({ NODE_ENV: "test", GRAPHIC_WRITES_ENABLED: "true" })).toBe(true);
    expect(contentWritesEnabled({ NODE_ENV: "test" })).toBe(false);
    expect(contentGraphicV2WritesEnabled(version2Environment)).toBe(true);
    expect(contentGraphicV2WritesEnabled({
      ...version2Environment,
      CONTENT_GRAPHIC_V2_WRITES_ENABLED: "false",
    })).toBe(false);
    expect(contentGraphicV2WritesEnabled({
      ...version2Environment,
      MEDIA_STORAGE_PERSISTENT: "false",
    })).toBe(true);
    expect(graphicWritesEnabled({
      ...version2Environment,
      MEDIA_STORAGE_PERSISTENT: "false",
    })).toBe(false);
    expect(errorCode(() => assertGraphicDataWritable(version2, true, false))).toBe("FORBIDDEN");
    expect(() => assertGraphicDataWritable(version2, true, true, false)).not.toThrow();
  });

  it("keeps media references behind media capability and ownership checks", () => {
    expect(errorCode(() => assertGraphicDataWritable(version2WithMedia, true, true, false))).toBe("FORBIDDEN");
    expect(() => assertGraphicDataWritable(version2WithMedia, true, true, true)).not.toThrow();
    expect(() => assertGraphicDataWritable(version2, true, true, false)).not.toThrow();
  });

  it("keeps V2 writes closed while allowing compatible reading and explicit conversion undo", () => {
    expect(errorCode(() => assertGraphicTransitionWritable(version2, version2, true, false, false))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicTransitionWritable(version2, current, true, false, true))).toBe("BAD_REQUEST");
    expect(() => assertGraphicTransitionWritable(version2, current, true, true, true, true)).not.toThrow();
    expect(errorCode(() => assertGraphicTransitionWritable(version2, current, true, true, false))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicTransitionWritable(version2, legacy, true, true, true))).toBe("BAD_REQUEST");
    expect(() => assertGraphicLaunchReadable(version2)).not.toThrow();
    expect(() => assertGraphicLaunchReady(version2, null)).not.toThrow();
    expect(errorCode(() => assertGraphicLaunchReady(version2, "media-1"))).toBe("BAD_REQUEST");
  });
});
