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
const future = { ...current, graphic: { schemaVersion: 2, future: true } } as SlideData;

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
    expect(() => assertGraphicDataWritable(current, true)).not.toThrow();
  });

  it("never rewrites a future graphic or strips an existing graphic", () => {
    expect(errorCode(() => assertGraphicDataWritable(future, true))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicTransitionWritable(current, legacy, true))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicTransitionWritable(future, future, true))).toBe("BAD_REQUEST");
    expect(() => assertGraphicTransitionWritable(legacy, legacy, false)).not.toThrow();
  });

  it("allows only an explicit activated conversion undo to restore legacy content", () => {
    expect(errorCode(() => assertGraphicTransitionWritable(current, legacy, true))).toBe("BAD_REQUEST");
    expect(() => assertGraphicTransitionWritable(current, legacy, true, true)).not.toThrow();
    expect(errorCode(() => assertGraphicTransitionWritable(current, legacy, false, true))).toBe("FORBIDDEN");
    expect(errorCode(() => assertGraphicTransitionWritable(future, legacy, true, true))).toBe("BAD_REQUEST");
  });

  it("preserves current reading but refuses to present a future format", () => {
    expect(() => assertGraphicLaunchReadable(current)).not.toThrow();
    expect(errorCode(() => assertGraphicLaunchReadable(future))).toBe("BAD_REQUEST");
  });

  it("refuses launch with a missing image or mismatched media identity", () => {
    expect(() => assertGraphicLaunchReady(current, null)).not.toThrow();
    expect(errorCode(() => assertGraphicLaunchReady(emptyTextImage, null))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicLaunchReady(textImageWithMedia, null))).toBe("BAD_REQUEST");
    expect(errorCode(() => assertGraphicLaunchReady(textImageWithMedia, "media-2"))).toBe("BAD_REQUEST");
    expect(() => assertGraphicLaunchReady(textImageWithMedia, "media-1")).not.toThrow();
    expect(errorCode(() => assertGraphicLaunchReady(future, null))).toBe("BAD_REQUEST");
  });
});
