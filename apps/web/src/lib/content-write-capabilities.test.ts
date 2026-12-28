import { contentGraphic } from "@slide-solution/shared";
import { describe, expect, it } from "vitest";
import {
  contentMediaWritesRequired,
  effectiveContentWritesEnabled,
} from "./content-write-capabilities";

const emptyV2 = contentGraphic.createEmptyGraphicV2();
const emptyImageV2 = contentGraphic.insertGraphicImage(emptyV2, "image").graphic;
const mediaV2 = contentGraphic.insertGraphicImage(emptyV2, "image", {
  assetId: "media-1",
  width: 1600,
  height: 900,
}).graphic;
const emptyV1 = contentGraphic.createGraphicPreset("title", {
  labels: { title: "Title", subtitle: "Subtitle" },
  createId: (role) => role,
});

describe("effective Content write capabilities", () => {
  it("keeps classic and text-only canonical content independent of media", () => {
    expect(contentMediaWritesRequired(null)).toBe(false);
    expect(contentMediaWritesRequired(emptyV2)).toBe(false);
    expect(contentMediaWritesRequired(emptyImageV2)).toBe(false);
    expect(effectiveContentWritesEnabled(null, true, false)).toBe(true);
    expect(effectiveContentWritesEnabled(emptyV2, true, false)).toBe(true);
    expect(effectiveContentWritesEnabled(emptyImageV2, true, false)).toBe(true);
  });

  it("requires media for Graphic V1 and non-null media references", () => {
    expect(contentMediaWritesRequired(emptyV1)).toBe(true);
    expect(contentMediaWritesRequired(mediaV2)).toBe(true);
    expect(effectiveContentWritesEnabled(emptyV1, true, false)).toBe(false);
    expect(effectiveContentWritesEnabled(mediaV2, true, false)).toBe(false);
    expect(effectiveContentWritesEnabled(emptyV1, true, true)).toBe(true);
    expect(effectiveContentWritesEnabled(mediaV2, true, true)).toBe(true);
  });

  it("keeps explicit Content read-only authoritative", () => {
    expect(effectiveContentWritesEnabled(null, false, true)).toBe(false);
    expect(effectiveContentWritesEnabled(emptyV2, false, true)).toBe(false);
    expect(effectiveContentWritesEnabled(mediaV2, false, true)).toBe(false);
  });

  it("keeps review candidates read-only without blocking the explicit source path", () => {
    expect(effectiveContentWritesEnabled(emptyV2, true, true, true)).toBe(false);
    expect(effectiveContentWritesEnabled(mediaV2, true, true, true)).toBe(false);
    expect(effectiveContentWritesEnabled(emptyV2, true, true, false)).toBe(true);
  });

  it("retains the V1 source media requirement until the first canonical edit", () => {
    expect(effectiveContentWritesEnabled(emptyV2, true, false, false, true)).toBe(false);
    expect(effectiveContentWritesEnabled(emptyV2, true, true, false, true)).toBe(true);
    expect(effectiveContentWritesEnabled(emptyV2, true, false, false, false)).toBe(true);
  });
});
