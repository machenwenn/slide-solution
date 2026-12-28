import { describe, expect, it, vi } from "vitest";
import { contentDataFromGraphic } from "./content";
import { contentDefinition } from "./authoring";
import {
  CONTENT_COMPOSITION_LAYOUTS,
  createContentComposition,
  type ContentCompositionElementRole,
} from "./content-compositions";
import { parseSlideData } from "./index";

describe("createContentComposition", () => {
  it.each(CONTENT_COMPOSITION_LAYOUTS)("creates an empty canonical V2 %s composition", (layout) => {
    const roles: ContentCompositionElementRole[] = [];
    const graphic = createContentComposition(layout, {
      createId: (role) => {
        roles.push(role);
        return role;
      },
    });
    const data = contentDataFromGraphic(graphic);
    expect(graphic.schemaVersion).toBe(2);
    expect(data.title).toBe("");
    expect(data.body).toBe("");
    expect(parseSlideData(data)).toEqual(data);
    expect(Object.keys(graphic.elements)).toHaveLength(roles.length);
    expect(new Set(roles).size).toBe(roles.length);
    expect(graphic.elementOrder).toHaveLength(roles.length);
    expect(graphic.readingOrder).toHaveLength(roles.length);
    for (const element of Object.values(graphic.elements)) {
      if (element.kind === "text") {
        expect(element.paragraphs.every((paragraph) => paragraph.segments.length === 0)).toBe(true);
      } else {
        expect(element.assetId).toBeNull();
        expect(element.alt).toBe("");
      }
    }
  });

  it("uses the canonical title and content geometry", () => {
    const graphic = createContentComposition("title-content", { createId: (role) => role });
    expect(graphic.elements.title).toMatchObject({
      rect: { x: 100, y: 70, width: 1400, height: 130 },
      fontSize: 64,
      align: "left",
    });
    expect(graphic.elements.text).toMatchObject({
      rect: { x: 100, y: 230, width: 1400, height: 590 },
      fontSize: 36,
      align: "left",
    });
  });

  it("uses the canonical centered title and subtitle geometry", () => {
    const graphic = createContentComposition("title-subtitle", { createId: (role) => role });
    expect(graphic.elements.title).toMatchObject({
      rect: { x: 150, y: 260, width: 1300, height: 180 },
      fontSize: 76,
      align: "center",
    });
    expect(graphic.elements.subtitle).toMatchObject({
      rect: { x: 200, y: 470, width: 1200, height: 120 },
      fontSize: 40,
      align: "center",
    });
  });

  it("keeps a blank composition empty", () => {
    const createId = vi.fn();
    const graphic = createContentComposition("blank", { createId });
    expect(graphic).toMatchObject({ elements: {}, elementOrder: [], readingOrder: [] });
    expect(createId).not.toHaveBeenCalled();
  });

  it("reuses text-image geometry with independent paint and reading orders", () => {
    const graphic = createContentComposition("text-image", { createId: (role) => role });
    expect(graphic.elements.text?.rect).toEqual({ x: 80, y: 232, width: 680, height: 600 });
    expect(graphic.elements.image).toMatchObject({
      rect: { x: 840, y: 232, width: 680, height: 600 },
      assetId: null,
      fit: "contain",
      focal: { x: 0.5, y: 0.5 },
    });
    expect(graphic.elementOrder).toEqual(["image", "title", "text"]);
    expect(graphic.readingOrder).toEqual(["title", "text", "image"]);
  });

  it("links quote and attribution without adding placeholder text", () => {
    const graphic = createContentComposition("quote", { createId: (role) => role });
    expect(graphic.elements.quote).toMatchObject({
      rect: { x: 160, y: 200, width: 1280, height: 360 },
      linkedQuote: { quoteId: "quote", attributionId: "attribution" },
    });
    expect(graphic.elements.attribution).toMatchObject({
      rect: { x: 160, y: 600, width: 1280, height: 100 },
      fontSize: 28,
      align: "right",
    });
  });

  it("generates distinct IDs for independent logical creations", () => {
    const first = createContentComposition();
    const second = createContentComposition();
    expect(first.elementOrder).not.toEqual(second.elementOrder);
    expect(first.readingOrder).not.toEqual(second.readingOrder);
  });

  it("refuses duplicate injected IDs instead of dropping an object", () => {
    expect(() => createContentComposition("title-content", { createId: () => "same" })).toThrow(/Duplicate/);
  });

  it("uses the canonical factory for content defaults and layout options", () => {
    const initial = contentDefinition.defaultData({ createId: (role) => role });
    expect(initial.graphic).toMatchObject({ schemaVersion: 2 });
    expect(initial.graphic?.elementOrder).toEqual(["title", "text"]);
    const blank = contentDefinition.defaultData({ contentLayout: "blank", createId: (role) => role });
    expect(blank.graphic).toMatchObject({ schemaVersion: 2, elements: {}, elementOrder: [] });
  });
});
