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
