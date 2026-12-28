import { describe, expect, it } from "vitest";
import { getSlideDefinition } from "./authoring";
import { getReadingSlideDefinition, readingSlideDefinitions } from "./reading";

describe("reading slide definitions", () => {
  it("keeps content reading behavior without the authoring factory", () => {
    expect("defaultData" in readingSlideDefinitions.content).toBe(false);
    expect(getReadingSlideDefinition("content")).toMatchObject({
      type: "content",
      category: "content",
      answerPolicy: "none",
      liveResults: false,
      revealOnAdvance: false,
      revealsAnswer: false,
    });
    expect(getReadingSlideDefinition("content")?.aggregate([], { type: "content", title: "", body: "" })).toEqual({
      type: "content",
    });
  });

  it("preserves question reading flags and the complete authoring registry", () => {
    expect(getReadingSlideDefinition("pickanswer")?.revealsAnswer).toBe(true);
    expect(getReadingSlideDefinition("missing")).toBeUndefined();
    const content = getSlideDefinition("content");
    const data = content?.defaultData({ createId: (role) => role });
    if (!data || data.type !== "content") throw new Error("Content default missing");
    expect(data.graphic?.schemaVersion).toBe(2);
  });
});
