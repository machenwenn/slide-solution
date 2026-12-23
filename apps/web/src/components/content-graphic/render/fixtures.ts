import { contentGraphic } from "@slide-solution/shared";
import type { GraphicContentDocument, GraphicMediaResolver, GraphicMediaSource } from "./types";

const localPixel = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWNwCv3/HwAFCQKWVF6+jgAAAABJRU5ErkJggg==";

export interface RendererFixture {
  readonly document: GraphicContentDocument;
  readonly media: GraphicMediaSource | null;
}

export interface RendererFixtures {
  readonly title: RendererFixture;
  readonly quote: RendererFixture;
  readonly landscape: RendererFixture;
  readonly portrait: RendererFixture;
  readonly longText: RendererFixture;
}

function textImage(orientation: "landscape" | "portrait", longText = false): RendererFixture {
  const document = contentGraphic.createGraphicPreset("text-image", {
    labels: {
      title: "Présentation 世界",
      text: longText ? "x".repeat(5000) : "Accents : éàç\n\nDeuxième paragraphe 中文",
      imageAlt: "Image locale de test",
    },
    createId: (role) => role,
  });
  const image = document.elements.image;
  if (!image || image.kind !== "image") throw new Error("Missing fixture image");
  image.assetId = `fixture-${orientation}`;
  image.fit = "cover";
  return {
    document,
    media: {
      assetId: image.assetId,
      width: orientation === "landscape" ? 1920 : 1080,
      height: orientation === "landscape" ? 1080 : 1920,
      mime: "image/png",
      url: localPixel,
    },
  };
}

export function createRendererFixtures(): RendererFixtures {
  const title = contentGraphic.createGraphicPreset("title", {
    labels: { title: "Titre accentué 世界", subtitle: "Sous-titre avec éàç" },
    createId: (role) => role,
  });
  const quote = contentGraphic.createGraphicPreset("quote", {
    labels: { quote: "Une citation avec des accents : éàç", attribution: "Autrice 或作者" },
    createId: (role) => role,
  });
  return {
    title: { document: title, media: null },
    quote: { document: quote, media: null },
    landscape: textImage("landscape"),
    portrait: textImage("portrait"),
    longText: textImage("landscape", true),
  };
}

export function resolveFixtureMedia(fixture: RendererFixture): GraphicMediaResolver {
  return (assetId) => Promise.resolve(fixture.media?.assetId === assetId ? fixture.media : null);
}
