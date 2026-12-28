import { contentGraphic } from "@slide-solution/shared";
import { describe, expect, it } from "vitest";
import { createRendererFixtures } from "./fixtures";

describe("renderer fixtures", () => {
  it("provides valid independent documents for every preset and orientation", () => {
    const fixtures = createRendererFixtures();
    const all = [fixtures.title, fixtures.quote, fixtures.landscape, fixtures.portrait, fixtures.longText];
    for (const fixture of all) {
      expect(() => contentGraphic.validateGraphicDocument(fixture.document)).not.toThrow();
      const image = fixture.document.elementOrder
        .map((id) => fixture.document.elements[id])
        .find((element): element is contentGraphic.GraphicImageElement => element?.kind === "image");
      if (image?.assetId) {
        expect(fixture.media?.assetId).toBe(image.assetId);
        expect(fixture.media?.width).toBeGreaterThan(0);
        expect(fixture.media?.height).toBeGreaterThan(0);
      }
    }
    expect(fixtures.landscape.media?.width).toBeGreaterThan(fixtures.landscape.media?.height ?? 0);
    expect(fixtures.portrait.media?.height).toBeGreaterThan(fixtures.portrait.media?.width ?? 0);
  });

  it("keeps a long chain at the documented bound and returns fresh fixtures", () => {
    const first = createRendererFixtures();
    const second = createRendererFixtures();
    const text = first.longText.document.elements.text;
    if (!text || text.kind !== "text") throw new Error("Missing long text");
    expect(contentGraphic.extractPlainText(first.longText.document)).toContain("x".repeat(5000));
    expect(first.longText.document).not.toBe(second.longText.document);
    text.paragraphs = [];
    expect(second.longText.document.elements.text).not.toEqual(text);
  });
});
