import { describe, expect, it } from "vitest";
import {
  contentDataFromGraphic,
  contentGraphic,
  type SlideData,
} from "@slide-solution/shared";
import {
  assertGraphicDataWritable,
  assertGraphicLaunchReadable,
  assertGraphicTransitionWritable,
  graphicWritesEnabled,
} from "./graphic-writes";

const graphic = contentGraphic.createGraphicPreset("title", {
  labels: { title: "Title", subtitle: "Subtitle" },
  createId: (role) => role,
});
const current = contentDataFromGraphic(graphic);
const legacy: SlideData = { type: "content", title: "Legacy", body: "Body" };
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

  it("preserves current reading but refuses to present a future format", () => {
    expect(() => assertGraphicLaunchReadable(current)).not.toThrow();
    expect(errorCode(() => assertGraphicLaunchReadable(future))).toBe("BAD_REQUEST");
  });
});
