import { describe, expect, it } from "vitest";
import { convertGraphicV1ToV2 } from "../content-graphic/conversion";
import { createGraphicPreset } from "../content-graphic/presets";
import { validateGraphic } from "../content-graphic/schema";
import { slideDocumentV1Schema } from "../document-v1";
import { parseSlideData } from "./index";
import {
  contentDataFromGraphic,
  contentLaunchError,
  contentMediaConcordanceError,
  convertLegacyContentToGraphic,
  deriveContentLegacyFields,
  type ContentSlideData,
} from "./content";

function preset(kind: "title" | "text-image" | "quote") {
  return createGraphicPreset(kind, {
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
    expect(parsed.type === "content" && parsed.graphic?.schemaVersion).toBe(1);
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
    const longGraphic = validateGraphic({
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

  it("enforces graphic and Slide image identity while preserving legacy images", () => {
    const initial = preset("text-image");
    const image = initial.elements.image;
    if (image?.kind !== "image") throw new Error("Missing image");
    const graphic = validateGraphic({
      ...initial,
      elements: { ...initial.elements, image: { ...image, assetId: "media-1" } },
    });
    const data = contentDataFromGraphic(graphic);
    expect(contentMediaConcordanceError(data, "media-1")).toBeNull();
    expect(contentMediaConcordanceError(data, "media-2")).toMatch(/does not match/);
    expect(slideDocumentV1Schema.safeParse({
      id: "slide",
      data,
      timerSeconds: 30,
      speakerNotes: null,
      imageId: "media-1",
    }).success).toBe(true);
    expect(slideDocumentV1Schema.safeParse({
      id: "slide",
      data,
      timerSeconds: 30,
      speakerNotes: null,
      imageId: "media-2",
    }).success).toBe(false);
    expect(slideDocumentV1Schema.safeParse({
      id: "legacy",
      data: { type: "content", title: "Old", body: "Legacy" },
      timerSeconds: 30,
      speakerNotes: null,
      imageId: "legacy-media",
    }).success).toBe(true);
  });

  it("launches V2 only with null singular aliases and preserves relational media in the document", () => {
    const initial = preset("text-image");
    const image = initial.elements.image;
    if (image?.kind !== "image") throw new Error("Missing image");
    const v1 = validateGraphic({
      ...initial,
      elements: { ...initial.elements, image: { ...image, assetId: "media-1" } },
    });
    const data = contentDataFromGraphic(convertGraphicV1ToV2(v1));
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

  it("converts every preset without mutating or truncating the legacy content", () => {
    const legacy: ContentSlideData = {
      type: "content",
      title: "Legacy title",
      body: "First line\nSecond line with accents: éà和 😀",
    };
    const original = structuredClone(legacy);
    for (const kind of ["title", "text-image", "quote"] as const) {
      const converted = convertLegacyContentToGraphic(legacy, null, kind, {
        createId: (role) => `converted-${role}`,
      });
      expect(converted.imageId).toBeNull();
      expect(converted.data.title).toBe(legacy.title);
      expect(converted.data.body).toBe(legacy.body);
      expect(converted.data.graphic).toMatchObject({ schemaVersion: 1, preset: kind });
      expect(contentLaunchError(converted.data, null)).toBeNull();
    }
    expect(legacy).toEqual(original);
  });

  it("preserves an existing image only for text-image conversion", () => {
    const legacy: ContentSlideData = { type: "content", title: "Old", body: "Legacy" };
    const converted = convertLegacyContentToGraphic(legacy, "media-1", "text-image", {
      createId: (role) => role,
      imageAlt: "Legacy alt",
    });
    expect(converted.imageId).toBe("media-1");
    expect(contentMediaConcordanceError(converted.data, "media-1")).toBeNull();
    expect(contentLaunchError(converted.data, "media-1")).toBeNull();
    expect(converted.data.graphic).toMatchObject({
      elements: { image: { assetId: "media-1", alt: "Legacy alt" } },
    });
    expect(() => convertLegacyContentToGraphic(legacy, "media-1", "title", {
      createId: (role) => role,
    })).toThrow(/text-image/);
    expect(() => convertLegacyContentToGraphic(legacy, "media-1", "quote", {
      createId: (role) => role,
    })).toThrow(/text-image/);
    expect(legacy).toEqual({ type: "content", title: "Old", body: "Legacy" });
  });

  it("allows an empty launch image but rejects a media identity mismatch", () => {
    const empty = contentDataFromGraphic(preset("text-image"));
    expect(contentLaunchError(empty, null)).toBeNull();
    const withImage = convertLegacyContentToGraphic(
      { type: "content", title: "Title", body: "Body" },
      "media-1",
      "text-image",
      { createId: (role) => role },
    ).data;
    expect(contentLaunchError(withImage, null)).toBe("media-mismatch");
    expect(contentLaunchError(withImage, "media-2")).toBe("media-mismatch");
    expect(contentLaunchError(withImage, "media-1")).toBeNull();
    expect(contentLaunchError({ type: "content", title: "Old", body: "Legacy" }, "legacy-media")).toBeNull();
  });

  it("keeps empty and whitespace text canonical and launchable for every preset", () => {
    for (const kind of ["title", "text-image", "quote"] as const) {
      const empty = createGraphicPreset(kind, { labels: {}, createId: (role) => role });
      const data = contentDataFromGraphic(empty);
      expect(parseSlideData(data)).toEqual(data);
      expect(contentLaunchError(data, null)).toBeNull();
      for (const element of Object.values(empty.elements)) {
        if (element.kind === "text") expect(element.paragraphs).toEqual([{ segments: [] }]);
      }

      const whitespace = createGraphicPreset(kind, {
        labels: { title: " ", subtitle: " ", text: " ", quote: " ", attribution: " " },
        createId: (role) => role,
      });
      expect(parseSlideData(contentDataFromGraphic(whitespace))).toEqual(contentDataFromGraphic(whitespace));
      expect(contentLaunchError(contentDataFromGraphic(whitespace), null)).toBeNull();
    }
  });
});
