import { describe, expect, it } from "vitest";
import { maskSlideData } from "./session";
import type { QuizSlideData, ContentSlideData } from "./slides";

const quiz: QuizSlideData = {
  type: "quiz",
  title: "Q1",
  question: "2+2?",
  options: ["3", "4"],
  correctIndex: 1,
};

const content: ContentSlideData = { type: "content", title: "Intro", body: "hello" };

describe("maskSlideData", () => {
  it("hides correctIndex before the reveal", () => {
    for (const phase of ["lobby", "show", "locked"] as const) {
      const masked = maskSlideData(quiz, phase) as Record<string, unknown>;
      expect(masked).not.toHaveProperty("correctIndex");
      expect(masked.options).toEqual(["3", "4"]);
    }
  });

  it("reveals correctIndex from the reveal phase on", () => {
    for (const phase of ["reveal", "results", "podium", "ended"] as const) {
      const masked = maskSlideData(quiz, phase) as Record<string, unknown>;
      expect(masked.correctIndex).toBe(1);
    }
  });

  it("passes content slides through unchanged", () => {
    expect(maskSlideData(content, "show")).toEqual(content);
  });
});
