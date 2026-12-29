import { describe, expect, it } from "vitest";
import { opaqueIdSchema, presentationSlideIdsSchema } from "./input-limits";
import { correctOrderPlayerPayloadSchema } from "../slides/correctorder";
import { matchPairsPlayerPayloadSchema } from "../slides/matchpairs";
import { futureGraphicContentSchema } from "../slides/content";

describe("shared input bounds", () => {
  it("accepts 128-character ids and rejects 129", () => {
    expect(opaqueIdSchema.safeParse("x".repeat(128)).success).toBe(true);
    expect(opaqueIdSchema.safeParse("x".repeat(129)).success).toBe(false);
  });

  it("bounds presentation id collections at 1000", () => {
    expect(presentationSlideIdsSchema.safeParse(Array.from({ length: 1000 }, (_, i) => `s${i}`)).success).toBe(true);
    expect(presentationSlideIdsSchema.safeParse(Array.from({ length: 1001 }, (_, i) => `s${i}`)).success).toBe(false);
  });

  it("bounds ordering and matching answers to ten entries", () => {
    expect(correctOrderPlayerPayloadSchema.safeParse({ order: Array.from({ length: 10 }, (_, i) => i) }).success).toBe(true);
    expect(correctOrderPlayerPayloadSchema.safeParse({ order: Array.from({ length: 11 }, (_, i) => i) }).success).toBe(false);
    expect(matchPairsPlayerPayloadSchema.safeParse({ matches: Array.from({ length: 10 }, (_, i) => i) }).success).toBe(true);
    expect(matchPairsPlayerPayloadSchema.safeParse({ matches: Array.from({ length: 11 }, (_, i) => i) }).success).toBe(false);
  });

  it("rejects excessive graphic depth and node counts before recursive parsing", () => {
    let nested: unknown = "value";
    for (let index = 0; index < 20; index += 1) nested = { nested };
    expect(futureGraphicContentSchema.safeParse({ schemaVersion: 3, nested }).success).toBe(false);
    expect(futureGraphicContentSchema.safeParse({
      schemaVersion: 3,
      values: Array.from({ length: 1001 }, () => null),
    }).success).toBe(false);
  });

  it("preserves Chinese text at the code-point bound", () => {
    expect(futureGraphicContentSchema.safeParse({
      schemaVersion: 3,
      text: "汉".repeat(5000),
    }).success).toBe(true);
    expect(futureGraphicContentSchema.safeParse({
      schemaVersion: 3,
      text: "汉".repeat(5001),
    }).success).toBe(false);
  });
});
