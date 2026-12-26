import { describe, expect, it } from "vitest";
import graphicV2CompositionFixture from "../../../../packages/shared/src/content-graphic/fixtures/graphic-v2-composition.json";
import {
  contentDataFromGraphic,
  contentGraphic,
} from "@slide-solution/shared";
import {
  buildRestoreSlideInput,
  buildUpdateSlideInput,
  parseHistoricalSlideRow,
  projectPublicSlide,
  readHistoricalDocument,
  UnrecognizedHistoricalFormatError,
} from "./document-v1-adapter";

const initial = contentGraphic.createGraphicPreset("text-image", {
  labels: { title: "Title", text: "Body", imageAlt: "Alt" },
  createId: (role) => role,
});
const image = initial.elements.image;
if (image?.kind !== "image") throw new Error("Missing image");
const graphic = contentGraphic.validateGraphic({
  ...initial,
  elements: { ...initial.elements, image: { ...image, assetId: "media-1" } },
});
const data = contentDataFromGraphic(graphic);

describe("graphic document adapter", () => {
  it("reads and restores the complete graphic and matching image id", () => {
    const slide = parseHistoricalSlideRow({
      id: "slide-1",
      position: 0,
      type: "content",
      data,
      timerSeconds: 30,
      speakerNotes: "Private note",
      imageId: "media-1",
    });
    expect(slide.data).toEqual(data);
    const document = readHistoricalDocument(
      { id: "deck-1", title: "Deck" },
      [{ id: "slide-1", position: 0, type: "content", data, timerSeconds: 30, imageId: "media-1" }],
    );
    expect(buildUpdateSlideInput(document, "slide-1", 4)).toMatchObject({
      data,
      imageId: "media-1",
      timerSeconds: null,
      version: 4,
    });
    expect(buildRestoreSlideInput(document, "slide-1", 2, undefined, "operation-1")).toMatchObject({
      data,
      imageId: "media-1",
      timerSeconds: null,
      speakerNotes: null,
      operationKey: "operation-1",
    });
  });

  it("keeps graphic data in public projection without private fields", () => {
    const slide = parseHistoricalSlideRow({
      id: "slide-1",
      position: 0,
      type: "content",
      data,
      timerSeconds: 30,
      speakerNotes: "Private note",
      imageId: "media-1",
    });
    const projected = projectPublicSlide(slide, 0, "show", null, "public");
    expect(projected.data).toEqual(data);
    expect(projected.timerSeconds).toBeNull();
    expect(projected).not.toHaveProperty("speakerNotes");
    expect(projected).not.toHaveProperty("imageId");
    expect(JSON.stringify(projected)).not.toContain("Private note");
  });

  it("reads V2 without mutation and rejects a malformed V2 as V2", () => {
    const version2 = contentDataFromGraphic(graphicV2CompositionFixture as contentGraphic.GraphicContentV2);
    const before = structuredClone(version2);
    const slide = parseHistoricalSlideRow({
      id: "version-2",
      position: 0,
      type: "content",
      data: version2,
      timerSeconds: 30,
      speakerNotes: "Private note",
      imageId: null,
    });
    expect(slide.data).toEqual(version2);
    expect(slide.timerSeconds).toBe(30);
    expect(slide.speakerNotes).toBe("Private note");
    expect(version2).toEqual(before);
    expect(() => parseHistoricalSlideRow({
      id: "malformed-version-2",
      position: 0,
      type: "content",
      data: {
        ...version2,
        graphic: { ...version2.graphic, elementOrder: ["missing"] },
      },
      timerSeconds: null,
      imageId: null,
    })).toThrowError(UnrecognizedHistoricalFormatError);
  });

  it("reads a future graphic without converting it to version 1", () => {
    const future = { ...data, graphic: { schemaVersion: 3, future: true } };
    const slide = parseHistoricalSlideRow({
      id: "future",
      position: 0,
      type: "content",
      data: future,
      timerSeconds: 30,
      imageId: null,
    });
    expect(slide.data).toEqual(future);
  });
});
