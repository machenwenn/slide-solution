import { describe, expect, it } from "vitest";
import { z } from "zod";
import { graphicTextSegmentSchema } from "../content-graphic/schema";
import { presentationDocumentV1Schema } from "../presentation/document-v1";
import { correctIndexesOf, pickAnswerSlideDataObject } from "../slides/pickanswer";
import { slideDataSchema } from "../slides";

describe("Zod v4 compatibility", () => {
  it("reports structured issues for invalid input", () => {
    const result = pickAnswerSlideDataObject.safeParse({
      type: "pickanswer",
      question: "Q",
      options: ["A"],
      correctIndex: 0,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(z.ZodError);
      expect(result.error.issues.length).toBeGreaterThan(0);
      expect(Array.isArray(result.error.issues[0]?.path)).toBe(true);
    }
  });

  it("preserves legacy and multi-correct unions", () => {
    const legacy = pickAnswerSlideDataObject.parse({
      type: "pickanswer",
      question: "Q",
      options: ["A", "B"],
      correctIndex: 1,
    });
    const multiple = pickAnswerSlideDataObject.parse({
      type: "pickanswer",
      question: "Q",
      options: ["A", "B"],
      correctIndexes: [0, 1],
      multiCorrect: true,
    });
    expect(slideDataSchema.safeParse(legacy).success).toBe(true);
    expect(slideDataSchema.safeParse(multiple).success).toBe(true);
    expect(correctIndexesOf(legacy)).toEqual([1]);
    expect(correctIndexesOf(multiple)).toEqual([0, 1]);
  });

  it("applies existing defaults", () => {
    expect(pickAnswerSlideDataObject.parse({
      type: "pickanswer",
      question: "Q",
      options: ["A", "B"],
      correctIndex: 0,
    }).title).toBe("");
    expect(graphicTextSegmentSchema.parse({ text: "汉" })).toEqual({
      text: "汉",
      bold: false,
      italic: false,
    });
  });

  it("round-trips Unicode documents and nullable conversions", () => {
    const result = presentationDocumentV1Schema.safeParse({
      schemaVersion: 1,
      id: "deck-1",
      title: "Présentation 汉",
      slideOrder: ["slide-1"],
      slides: {
        "slide-1": {
          id: "slide-1",
          data: {
            type: "content",
            title: "Titre 汉",
            body: "Corps accentué",
          },
          timerSeconds: null,
          speakerNotes: null,
          imageId: null,
        },
      },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.title).toBe("Présentation 汉");
      expect(result.data.slides["slide-1"]?.timerSeconds).toBeNull();
      expect(result.data.slides["slide-1"]?.speakerNotes).toBeNull();
    }
  });
});
