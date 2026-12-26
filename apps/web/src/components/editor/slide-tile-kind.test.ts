import { describe, expect, it } from "vitest";
import { contentDataFromGraphic, contentGraphic, type SlideData } from "@slide-solution/shared";
import { slideTileKind, tileShowsTypeName } from "./slide-tile-kind";

const classicContent: SlideData = { type: "content", title: "Title", body: "Body" };

function graphicContent(): SlideData {
  const graphic = contentGraphic.createGraphicPreset("title", {
    labels: { title: "T", subtitle: "S" },
    createId: (role) => role,
  });
  return { type: "content", title: "T", body: "S", graphic };
}

function graphicV2Content(): SlideData {
  const graphic = contentGraphic.createGraphicPreset("title", {
    labels: { title: "T", subtitle: "S" },
    createId: (role) => role,
  });
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(graphic));
}

describe("slideTileKind", () => {
  it("classifies every quiz type through the shared registry", () => {
    for (const type of ["pickanswer", "truefalse", "correctorder", "matchpairs", "shortanswer"]) {
      expect(slideTileKind(type, { type } as SlideData)).toBe("quiz");
    }
  });

  it("does not classify non-quiz types by timer or name", () => {
    expect(slideTileKind("poll", { type: "poll" } as SlideData)).toBe("generic");
    expect(slideTileKind("wordcloud", { type: "wordcloud" } as SlideData)).toBe("generic");
    expect(slideTileKind("leaderboard", { type: "leaderboard" } as SlideData)).toBe("generic");
  });

  it("distinguishes classic, graphic and unsupported content", () => {
    expect(slideTileKind("content", classicContent)).toBe("classic-content");
    expect(slideTileKind("content", graphicContent())).toBe("graphic-content");
    expect(slideTileKind("content", graphicV2Content())).toBe("graphic-content");
    const unsupported = {
      type: "content",
      title: "",
      body: "",
      graphic: { schemaVersion: 99 },
    } as unknown as SlideData;
    expect(slideTileKind("content", unsupported)).toBe("graphic-unsupported");
  });

  it("falls back to unknown for unregistered types", () => {
    expect(slideTileKind("video", { type: "content", title: "", body: "" })).toBe("unknown");
  });

  it("shows a visible type name only for generic and unknown tiles", () => {
    expect(tileShowsTypeName("quiz")).toBe(false);
    expect(tileShowsTypeName("classic-content")).toBe(false);
    expect(tileShowsTypeName("graphic-content")).toBe(false);
    expect(tileShowsTypeName("graphic-unsupported")).toBe(false);
    expect(tileShowsTypeName("generic")).toBe(true);
    expect(tileShowsTypeName("unknown")).toBe(true);
  });
});
