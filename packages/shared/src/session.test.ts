import { describe, expect, it } from "vitest";
import { canJoinSession, maskSlideData, normalizeDisplayName } from "./session";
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
    for (const phase of ["reveal", "leaderboard", "ended"] as const) {
      const masked = maskSlideData(quiz, phase) as Record<string, unknown>;
      expect(masked.correctIndex).toBe(1);
    }
  });

  it("passes content slides through unchanged", () => {
    expect(maskSlideData(content, "show")).toEqual(content);
  });
});

describe("canJoinSession", () => {
  it("allows joining while the session is in the lobby", () => {
    expect(canJoinSession("lobby")).toBe(true);
  });

  it("allows joining at any moment of a running game", () => {
    expect(canJoinSession("running")).toBe(true);
  });

  it("rejects joining once the session has ended", () => {
    expect(canJoinSession("ended")).toBe(false);
  });
});

describe("normalizeDisplayName", () => {
  it("trims and lowercases so ban matching is case/space-insensitive", () => {
    expect(normalizeDisplayName("  Alice ")).toBe("alice");
    expect(normalizeDisplayName("ALICE")).toBe("alice");
    expect(normalizeDisplayName("Bob")).toBe("bob");
  });
});
