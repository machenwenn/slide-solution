import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { contentGraphic } from "@slide-solution/shared";
import { describe, expect, it } from "vitest";
import { ContentGraphicRenderer } from "./ContentGraphicRenderer";

function fixture() {
  const graphic = contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "Bonjour 世界", text: "Accents : éàç", imageAlt: "Image locale" },
    createId: (role) => role,
  });
  const title = graphic.elements.title;
  if (!title || title.kind !== "text") throw new Error("Missing title");
  title.paragraphs = [
    { segments: [{ text: "Bonjour ", bold: true, italic: false }, { text: "世界", bold: false, italic: true }] },
    { segments: [] },
  ];
  return graphic;
}

function v2Fixture() {
  const graphic = contentGraphic.convertGraphicV1ToV2(fixture());
  const title = graphic.elements.title;
  const image = graphic.elements.image;
  if (title?.kind !== "text" || image?.kind !== "image") throw new Error("Missing V2 elements");
  title.rotation = 45;
  image.rotation = 30;
  graphic.elementOrder = ["text", "image", "title"];
  graphic.readingOrder = ["title", "text", "image"];
  return graphic;
}

const resolveMedia = () => Promise.resolve(null);

describe("ContentGraphicRenderer", () => {
  it("renders rich React text and an explicit empty image at 16:9 scale", () => {
    const html = renderToStaticMarkup(
      React.createElement(ContentGraphicRenderer, {
        document: fixture(),
        resolveMedia,
        viewport: { width: 1280, height: 720 },
      }),
    );
    expect(html).toContain("transform:scale(0.8)");
    expect(html).toContain('data-element-id="title"');
    expect(html).toContain('data-media-state="empty"');
    expect(html).not.toContain("bg-surface-muted");
    expect(html).not.toContain("data-overflow");
    expect(html).toContain("font-weight:700");
    expect(html).toContain("font-style:italic");
    expect(html).toContain("Bonjour ");
    expect(html).toContain("世界");
    expect(html).toContain("<br/>");
  });

  it.each(["editor", "projector", "player", "thumbnail"] as const)(
    "paints images before text on %s while preserving order within each family",
    (surface) => {
      const graphic = fixture();
      graphic.elementOrder = ["title", "text", "image"];
      const html = renderToStaticMarkup(
        React.createElement(ContentGraphicRenderer, {
          document: graphic,
          resolveMedia,
          surface,
          viewport: { width: 1600, height: 900 },
        }),
      );
      const image = html.indexOf('data-element-id="image"');
      const title = html.indexOf('data-element-id="title"');
      const text = html.indexOf('data-element-id="text"');
      expect(image).toBeGreaterThanOrEqual(0);
      expect(image).toBeLessThan(title);
      expect(title).toBeLessThan(text);
    },
  );

  it.each(["editor", "projector", "player", "thumbnail"] as const)(
    "uses V2 reading order for DOM and paint order for depth on %s",
    (surface) => {
      const html = renderToStaticMarkup(
        React.createElement(ContentGraphicRenderer, {
          document: v2Fixture(),
          resolveMedia,
          surface,
          viewport: { width: 1600, height: 900 },
        }),
      );
      const title = html.indexOf('data-element-id="title"');
      const text = html.indexOf('data-element-id="text"');
      const image = html.indexOf('data-element-id="image"');
      expect(title).toBeGreaterThanOrEqual(0);
      expect(title).toBeLessThan(text);
      expect(text).toBeLessThan(image);
      expect(html).toMatch(/data-element-id="title"[^>]*style="[^"]*z-index:2/);
      expect(html).toMatch(/data-element-id="text"[^>]*style="[^"]*z-index:0/);
      expect(html).toMatch(/data-element-id="image"[^>]*style="[^"]*z-index:1/);
      expect(html).toContain("rotate(45deg)");
      expect(html).toContain("rotate(30deg)");
      expect(html).toContain("transform-origin:center");
    },
  );

  it("centers a rotated V2 composition inside a 4:3 viewport", () => {
    const html = renderToStaticMarkup(
      React.createElement(ContentGraphicRenderer, {
        document: v2Fixture(),
        resolveMedia,
        viewport: { width: 1024, height: 768 },
      }),
    );
    expect(html).toContain("top:96px");
    expect(html).toContain("width:1024px");
    expect(html).toContain("height:576px");
    expect(html).toContain("transform:scale(0.64)");
    expect(html).toContain("rotate(45deg)");
    expect(html).toContain("rotate(30deg)");
  });

  it("keeps loading media transparent while metadata is unresolved", () => {
    const graphic = fixture();
    const image = graphic.elements.image;
    if (!image || image.kind !== "image") throw new Error("Missing image");
    image.assetId = "media-1";
    const html = renderToStaticMarkup(
      React.createElement(ContentGraphicRenderer, {
        document: graphic,
        resolveMedia,
        viewport: { width: 1600, height: 900 },
      }),
    );
    expect(html).toContain('data-media-state="loading"');
    expect(html).not.toContain("bg-surface-muted");
  });

  it("centers the logical surface inside a 4:3 viewport", () => {
    const html = renderToStaticMarkup(
      React.createElement(ContentGraphicRenderer, {
        document: fixture(),
        resolveMedia,
        viewport: { width: 1024, height: 768 },
      }),
    );
    expect(html).toContain("top:96px");
    expect(html).toContain("width:1024px");
    expect(html).toContain("height:576px");
    expect(html).toContain("transform:scale(0.64)");
  });

  it("uses temporary rectangles without mutating the document", () => {
    const graphic = fixture();
    const before = structuredClone(graphic);
    const html = renderToStaticMarkup(
      React.createElement(ContentGraphicRenderer, {
        document: graphic,
        resolveMedia,
        viewport: { width: 1600, height: 900 },
        temporaryRects: { title: { x: 999, y: 64, width: 500, height: 128 } },
      }),
    );
    expect(html).toContain("left:999px");
    expect(html).toContain("width:500px");
    expect(graphic).toEqual(before);
  });

  it("uses temporary rotations without mutating stored angles", () => {
    const graphic = v2Fixture();
    const before = structuredClone(graphic);
    const html = renderToStaticMarkup(
      React.createElement(ContentGraphicRenderer, {
        document: graphic,
        resolveMedia,
        viewport: { width: 1600, height: 900 },
        temporaryRotations: { title: 135, image: 0 },
      }),
    );
    expect(html).toContain("rotate(135deg)");
    expect(html).not.toContain("rotate(45deg)");
    expect(html).not.toContain("rotate(30deg)");
    expect(graphic).toEqual(before);
  });

  it("clips off-plan pixels at the logical viewport without moving the object", () => {
    const html = renderToStaticMarkup(
      React.createElement(ContentGraphicRenderer, {
        document: fixture(),
        resolveMedia,
        viewport: { width: 1600, height: 900 },
        temporaryRects: { title: { x: -120, y: -60, width: 400, height: 300 } },
      }),
    );
    expect(html).toContain("left:-120px");
    expect(html).toContain("top:-60px");
    expect(html).toMatch(/data-graphic-viewport="true" style="[^"]*overflow:hidden/);
    const rect = { x: -120, y: -60, width: 400, height: 300 };
    expect(Math.min(1600, rect.x + rect.width) - Math.max(0, rect.x)).toBe(280);
    expect(Math.min(900, rect.y + rect.height) - Math.max(0, rect.y)).toBe(240);
  });

  it("omits active diagnostic hooks for decorative rendering", () => {
    const html = renderToStaticMarkup(
      React.createElement(ContentGraphicRenderer, {
        document: fixture(),
        resolveMedia,
        surface: "thumbnail",
        diagnostics: false,
        viewport: { width: 1600, height: 900 },
      }),
    );
    expect(html).not.toContain("data-graphic-viewport");
    expect(html).not.toContain("data-element-id");
    expect(html).not.toContain("data-media-state");
  });
});
