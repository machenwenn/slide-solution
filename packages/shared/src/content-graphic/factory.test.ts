import { describe, expect, it } from "vitest";
import { createGraphicV2 } from "./factory";
import { graphicContentV2Schema } from "./document-v2";

const labels = {
  title: "Title",
  subtitle: "Subtitle",
  text: "Body",
  quote: "Quote",
  attribution: "Author",
  imageAlt: "Alt",
};

describe("createGraphicV2", () => {
  it("creates the title model at the recipe coordinates", () => {
    const graphic = createGraphicV2("title", { labels, createId: (role) => role });
    expect(graphic.schemaVersion).toBe(2);
    expect(graphic.originPreset).toBe("title");
    expect(graphic.elements.title).toMatchObject({
      kind: "text",
      role: "title",
      rect: { x: 120, y: 240, width: 1360, height: 210 },
      fontSize: 72,
      align: "center",
      rotation: 0,
    });
    expect(graphic.elements.subtitle).toMatchObject({
      kind: "text",
      role: "subtitle",
      rect: { x: 160, y: 490, width: 1280, height: 140 },
      fontSize: 36,
      align: "center",
      rotation: 0,
    });
    expect(graphic.elementOrder).toEqual(["title", "subtitle"]);
    expect(graphic.readingOrder).toEqual(["title", "subtitle"]);
    expect(graphicContentV2Schema.safeParse(graphic).success).toBe(true);
  });

  it("creates text-image with localized text and an explicit empty image zone", () => {
    const graphic = createGraphicV2("text-image", { labels, createId: (role) => role });
    expect(graphic.schemaVersion).toBe(2);
    expect(graphic.originPreset).toBe("text-image");
    expect(graphic.elements.title).toMatchObject({ role: "title", fontSize: 56, rotation: 0 });
    expect(graphic.elements.text).toMatchObject({ role: "text", fontSize: 32, rotation: 0 });
    expect(graphic.elements.image).toMatchObject({
      kind: "image",
      role: "image",
      assetId: null,
      alt: "Alt",
      rotation: 0,
    });
    expect(graphic.elementOrder).toEqual(["image", "title", "text"]);
    expect(graphic.readingOrder).toEqual(["title", "text", "image"]);
    expect(graphicContentV2Schema.safeParse(graphic).success).toBe(true);
  });

  it("creates the quote model with linked quote and independent text blocks", () => {
    const graphic = createGraphicV2("quote", { labels, createId: (role) => role });
    expect(graphic.schemaVersion).toBe(2);
    expect(graphic.originPreset).toBe("quote");
    expect(graphic.elements.quote).toMatchObject({
      kind: "text",
      role: "quote",
      rotation: 0,
      linkedQuote: { quoteId: "quote", attributionId: "attribution" },
    });
    expect(graphic.elements.attribution).toMatchObject({
      kind: "text",
      role: "attribution",
      rotation: 0,
    });
    expect(graphic.elementOrder).toEqual(["quote", "attribution"]);
    expect(graphic.readingOrder).toEqual(["quote", "attribution"]);
    expect(graphicContentV2Schema.safeParse(graphic).success).toBe(true);
  });

  it("rejects duplicate caller-provided ids", () => {
    expect(() =>
      createGraphicV2("title", { labels, createId: () => "same" }),
    ).toThrow(RangeError);
  });

  it("supports imageSide left for text-image", () => {
    const graphic = createGraphicV2("text-image", {
      labels,
      createId: (role) => role,
      imageSide: "left",
    });
    const image = graphic.elements.image;
    const text = graphic.elements.text;
    if (image?.kind !== "image" || text?.kind !== "text") throw new Error("Missing elements");
    expect(image.rect.x).toBe(80);
    expect(text.rect.x).toBe(840);
  });

  it("supports custom background", () => {
    const graphic = createGraphicV2("title", {
      labels,
      createId: (role) => role,
      background: "#000000",
    });
    expect(graphic.background).toBe("#000000");
  });
});
