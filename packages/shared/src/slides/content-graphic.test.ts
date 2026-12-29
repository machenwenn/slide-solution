import { describe, expect, it } from "vitest";
import { createGraphicV2 } from "../content-graphic/factory";
import { graphicContentV2Schema } from "../content-graphic/document-v2";
import { slideDocumentV1Schema } from "../presentation/document-v1";
import { parseSlideData } from "./index";
import {
  contentDataFromGraphic,
  contentLaunchError,
  contentMediaConcordanceError,
  deriveContentLegacyFields,
} from "./content";

function preset(kind: "title" | "text-image" | "quote") {
  return createGraphicV2(kind, {
    labels: {
      title: "Title",
      subtitle: "Subtitle",
      text: "Body",
      quote: "Quote",
      attribution: "Author",
      imageAlt: "Local image",
    },
    createId: (role) => role,
  });
}

describe("content graphic integration", () => {
  it("derives deterministic legacy fields for every preset", () => {
    expect(deriveContentLegacyFields(preset("title"))).toEqual({ title: "Title", body: "Subtitle" });
    expect(deriveContentLegacyFields(preset("text-image"))).toEqual({ title: "Title", body: "Body" });
    expect(deriveContentLegacyFields(preset("quote"))).toEqual({ title: "Author", body: "Quote" });
  });

  it("round-trips structured content without stripping graphic", () => {
    const data = contentDataFromGraphic(preset("text-image"));
    const parsed = parseSlideData(data);
    expect(parsed).toEqual(data);
    expect(parsed.type === "content" && parsed.graphic?.schemaVersion).toBe(2);
    expect(JSON.parse(JSON.stringify(parsed))).toEqual(parsed);
  });

  it("rejects legacy fields that disagree with structured text", () => {
    const data = contentDataFromGraphic(preset("title"));
    expect(() => parseSlideData({ ...data, title: "Different" })).toThrow(/derived/);
    expect(() => parseSlideData({ ...data, body: "Different" })).toThrow(/derived/);
  });

  it("refuses derivation beyond legacy bounds instead of truncating", () => {
    const graphic = preset("quote");
    const attribution = graphic.elements.attribution;
    if (attribution?.kind !== "text") throw new Error("Missing attribution");
    const longGraphic = graphicContentV2Schema.parse({
      ...graphic,
      elements: {
        ...graphic.elements,
        attribution: {
          ...attribution,
          paragraphs: [{ segments: [{ text: "x".repeat(201), bold: false, italic: false }] }],
        },
      },
    });
    expect(() => deriveContentLegacyFields(longGraphic)).toThrow(/200/);
  });

  it("preserves a future graphic for reading but not as a current graphic", () => {
    const data = {
      ...contentDataFromGraphic(preset("title")),
      graphic: { schemaVersion: 3, future: { nested: true } },
    };
    const parsed = parseSlideData(data);
    expect(parsed).toEqual(data);
    expect(parsed.type === "content" && parsed.graphic?.schemaVersion).toBe(3);
  });

  it("enforces graphic and Slide image identity for V2", () => {
    const initial = preset("text-image");
    const image = initial.elements.image;
    if (image?.kind !== "image") throw new Error("Missing image");
    const graphic = graphicContentV2Schema.parse({
      ...initial,
      elements: { ...initial.elements, image: { ...image, assetId: "media-1" } },
    });
    const data = contentDataFromGraphic(graphic);
    expect(contentMediaConcordanceError(data, null)).toBeNull();
    expect(contentMediaConcordanceError(data, "media-1")).toMatch(/requires Slide.imageId to be null/);
    expect(slideDocumentV1Schema.safeParse({
      id: "slide",
      data,
      timerSeconds: 30,
      speakerNotes: null,
      imageId: null,
    }).success).toBe(true);
    expect(slideDocumentV1Schema.safeParse({
      id: "slide",
      data,
      timerSeconds: 30,
      speakerNotes: null,
      imageId: "media-1",
    }).success).toBe(false);
  });

  it("launches V2 only with null singular aliases and preserves relational media in the document", () => {
    const initial = preset("text-image");
    const image = initial.elements.image;
    if (image?.kind !== "image") throw new Error("Missing image");
    const graphic = graphicContentV2Schema.parse({
      ...initial,
      elements: { ...initial.elements, image: { ...image, assetId: "media-1" } },
    });
    const data = contentDataFromGraphic(graphic);
    expect(data.graphic).toMatchObject({
      schemaVersion: 2,
      elements: { image: { assetId: "media-1" } },
    });
    expect(contentMediaConcordanceError(data, null)).toBeNull();
    expect(contentMediaConcordanceError(data, "media-1")).toMatch(/requires Slide.imageId to be null/);
    expect(contentLaunchError(data, null)).toBeNull();
    expect(contentLaunchError(data, "media-1")).toBe("media-mismatch");
    expect(slideDocumentV1Schema.safeParse({
      id: "slide-v2",
      data,
      timerSeconds: null,
      speakerNotes: null,
      imageId: null,
    }).success).toBe(true);
  });

  it("allows an empty launch image but rejects a non-null singular alias for V2", () => {
    const empty = contentDataFromGraphic(preset("text-image"));
    expect(contentLaunchError(empty, null)).toBeNull();
    expect(contentLaunchError(empty, "media-1")).toBe("media-mismatch");
    const withImage = preset("text-image");
    const image = withImage.elements.image;
    if (image?.kind !== "image") throw new Error("Missing image preset");
    const withAsset = contentDataFromGraphic(graphicContentV2Schema.parse({
      ...withImage,
      elements: {
        ...withImage.elements,
        image: { ...image, assetId: "media-1" },
      },
    }));
    expect(contentLaunchError(withAsset, null)).toBeNull();
    expect(contentLaunchError(withAsset, "media-1")).toBe("media-mismatch");
  });

  it("keeps empty and whitespace text canonical and launchable for every preset", () => {
    for (const kind of ["title", "text-image", "quote"] as const) {
      const empty = createGraphicV2(kind, { labels: {}, createId: (role) => role });
      const data = contentDataFromGraphic(empty);
      expect(parseSlideData(data)).toEqual(data);
      expect(contentLaunchError(data, null)).toBeNull();
      for (const element of Object.values(empty.elements)) {
        if (element.kind === "text") expect(element.paragraphs).toEqual([{ segments: [] }]);
      }

      const whitespace = createGraphicV2(kind, {
        labels: { title: " ", subtitle: " ", text: " ", quote: " ", attribution: " " },
        createId: (role) => role,
      });
      expect(parseSlideData(contentDataFromGraphic(whitespace))).toEqual(contentDataFromGraphic(whitespace));
      expect(contentLaunchError(contentDataFromGraphic(whitespace), null)).toBeNull();
    }
  });
});
