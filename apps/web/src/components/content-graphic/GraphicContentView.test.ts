import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { contentDataFromGraphic, contentGraphic } from "@slide-solution/shared";
import { describe, expect, it } from "vitest";
import { GraphicContentView } from "./GraphicContentView";

function v2Data() {
  const graphic = contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "V2 title", text: "V2 body", imageAlt: "V2 image" },
    createId: (role) => role,
  });
  const converted = contentGraphic.convertGraphicV1ToV2(graphic);
  const title = converted.elements.title;
  const image = converted.elements.image;
  if (title?.kind !== "text" || image?.kind !== "image") throw new Error("Missing V2 elements");
  title.rotation = 45;
  image.rotation = 30;
  return contentDataFromGraphic(converted);
}

function v1Data() {
  return contentDataFromGraphic(contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "V1 title", text: "V1 body", imageAlt: "V1 image" },
    createId: (role) => role,
  }));
}

function v1AdditionalTextData() {
  const base = contentGraphic.createGraphicPreset("title", {
    labels: { title: "Title", subtitle: "Subtitle" },
    createId: (role) => role,
  });
  const template = base.elements.title;
  if (template?.kind !== "text") throw new Error("Missing title template");
  return contentDataFromGraphic(contentGraphic.validateGraphic({
    ...base,
    elements: {
      ...base.elements,
      extra: {
        ...template,
        id: "extra",
        role: "quote",
        paragraphs: contentGraphic.paragraphsFromText("Additional"),
      },
    },
    elementOrder: [...base.elementOrder, "extra"],
  }));
}

describe("GraphicContentView V2 reading", () => {
  it.each(["editor", "projector", "player", "thumbnail"] as const)(
    "renders a valid V2 document on %s",
    (surface) => {
      const html = renderToStaticMarkup(
        React.createElement(GraphicContentView, {
          data: v2Data(),
          surface,
          slideId: "slide-v2",
        }),
      );
      expect(html).toContain("V2 title");
      expect(html).toContain("V2 body");
      expect(html).toContain("rotate(45deg)");
      expect(html).toContain("rotate(30deg)");
      expect(html).not.toContain("newer format");
    },
  );
});

describe("GraphicContentView normalized reading", () => {
  it.each(["editor", "projector", "player", "thumbnail"] as const)(
    "renders V1 through the normalized reader on %s",
    (surface) => {
      const data = v1Data();
      const original = structuredClone(data);
      const html = renderToStaticMarkup(
        React.createElement(GraphicContentView, {
          data,
          imageId: null,
          surface,
          slideId: "slide-v1",
        }),
      );
      expect(html).toContain("V1 title");
      expect(html).toContain("V1 body");
      expect(html).not.toContain("newer format");
      expect(data).toEqual(original);
    },
  );

  it("uses V2 reading order while preserving the V1 source", () => {
    const data = v1Data();
    const html = renderToStaticMarkup(
      React.createElement(GraphicContentView, {
        data,
        imageId: null,
        surface: "editor",
        slideId: "slide-v1",
      }),
    );
    const title = html.indexOf('data-element-id="title"');
    const body = html.indexOf('data-element-id="text"');
    const image = html.indexOf('data-element-id="image"');
    expect(title).toBeGreaterThanOrEqual(0);
    expect(body).toBeGreaterThan(title);
    expect(image).toBeGreaterThan(body);
    expect(data.graphic?.schemaVersion).toBe(1);
  });

  it("renders additional V1 text while derived-field changes require review", () => {
    const data = v1AdditionalTextData();
    const original = structuredClone(data);
    const html = renderToStaticMarkup(
      React.createElement(GraphicContentView, {
        data,
        imageId: null,
        surface: "editor",
        slideId: "slide-extra",
      }),
    );
    expect(html).toContain("Title");
    expect(html).toContain("Subtitle");
    expect(html).toContain("Additional");
    expect(html).toContain('data-element-id="extra"');
    expect(html).not.toContain("newer format");
    expect(data).toEqual(original);
  });

  it("leaves classic content to its existing surface adapter", () => {
    const data = { type: "content", title: "Classic", body: "Body" } as const;
    const html = renderToStaticMarkup(
      React.createElement(GraphicContentView, {
        data,
        surface: "projector",
        slideId: "slide-classic",
      }),
    );
    expect(html).toBe("");
    expect(data).toEqual({ type: "content", title: "Classic", body: "Body" });
  });

  it("keeps an explicit fallback for an unsupported future document", () => {
    const data = {
      ...v1Data(),
      graphic: { schemaVersion: 3, future: true },
    };
    const html = renderToStaticMarkup(
      React.createElement(GraphicContentView, {
        data,
        surface: "projector",
        slideId: "slide-future",
      }),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("newer format");
    expect(data.graphic.schemaVersion).toBe(3);
  });
});
