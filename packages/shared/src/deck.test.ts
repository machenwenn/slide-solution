import { describe, expect, it } from "vitest";

import { DECK_TITLE_MAX_LENGTH, deckTitleSchema } from "./deck";

describe("deckTitleSchema", () => {
  it("the deck title limit is 50 characters", () => {
    expect(DECK_TITLE_MAX_LENGTH).toBe(50);
  });

  it("accepts a normal title", () => {
    expect(deckTitleSchema.parse("My deck")).toBe("My deck");
  });

  it("trims surrounding whitespace", () => {
    expect(deckTitleSchema.parse("  padded  ")).toBe("padded");
  });

  it("rejects an empty or whitespace-only title", () => {
    expect(deckTitleSchema.safeParse("").success).toBe(false);
    expect(deckTitleSchema.safeParse("   ").success).toBe(false);
  });

  it("accepts a title at exactly the max length", () => {
    const max = "a".repeat(DECK_TITLE_MAX_LENGTH);
    expect(deckTitleSchema.parse(max)).toBe(max);
  });

  it("rejects a title one character over the max length", () => {
    const over = "a".repeat(DECK_TITLE_MAX_LENGTH + 1);
    expect(deckTitleSchema.safeParse(over).success).toBe(false);
  });

  it("rejects non-string input", () => {
    expect(deckTitleSchema.safeParse(42).success).toBe(false);
    expect(deckTitleSchema.safeParse(null).success).toBe(false);
  });
});
