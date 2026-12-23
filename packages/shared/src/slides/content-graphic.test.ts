import { describe, expect, it } from "vitest";
import { createGraphicPreset } from "../content-graphic/presets";
import { validateGraphic } from "../content-graphic/schema";
import { slideDocumentV1Schema } from "../document-v1";
import { parseSlideData } from "./index";
import {
  contentDataFromGraphic,
  contentMediaConcordanceError,
  deriveContentLegacyFields,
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
      graphic: { schemaVersion: 2, future: { nested: true } },
    };
    const parsed = parseSlideData(data);
    expect(parsed).toEqual(data);
    expect(parsed.type === "content" && parsed.graphic?.schemaVersion).toBe(2);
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
});
