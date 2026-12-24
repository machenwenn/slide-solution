import { afterEach, describe, expect, it } from "vitest";
import { contentGraphic } from "@slide-solution/shared";
import {
  clearGraphicOverflowCache,
  graphicOverflowCacheKey,
  measureGraphicOverflow,
} from "./graphic-overflow";
import { patchGraphicTextElement } from "./graphic-editing";

function preset() {
  return contentGraphic.createGraphicPreset("title", {
    labels: { title: "Title", subtitle: "Subtitle" },
    createId: (role) => role,
  });
}

afterEach(() => clearGraphicOverflowCache());

describe("graphic overflow measurement cache", () => {
  it("keys by graphic content and rendering parameters", () => {
    const graphic = preset();
    expect(graphicOverflowCacheKey(graphic)).toBe(graphicOverflowCacheKey(structuredClone(graphic)));
    const changed = patchGraphicTextElement(graphic, "title", { fontSize: 64 });
    expect(graphicOverflowCacheKey(changed)).not.toBe(graphicOverflowCacheKey(graphic));
  });

  it("reuses the same measurement promise for identical content", async () => {
    const graphic = preset();
    const first = measureGraphicOverflow(graphic);
    const second = measureGraphicOverflow(structuredClone(graphic));
    expect(second).toBe(first);
    await expect(first).resolves.toEqual([]);
  });
});
