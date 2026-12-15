import { describe, expect, it } from "vitest";

import { OPTION_COLORS, optionColor } from "./option-colors";

describe("quiz option color palette", () => {
  it("has exactly 4 entries: yellow, blue, green, red", () => {
    expect(OPTION_COLORS).toHaveLength(4);
    expect(OPTION_COLORS[0]?.box).toContain("yellow");
    expect(OPTION_COLORS[1]?.box).toContain("blue");
    expect(OPTION_COLORS[2]?.box).toContain("green");
    expect(OPTION_COLORS[3]?.box).toContain("red");
  });

  it("entries are pairwise distinct", () => {
    const boxes = OPTION_COLORS.map((c) => c.box);
    expect(new Set(boxes).size).toBe(4);
  });

  it("every entry has a box style and a bar style", () => {
    for (const c of OPTION_COLORS) {
      expect(c.box).toMatch(/^border-/);
      expect(c.bar).toMatch(/^bg-/);
    }
  });

  it("optionColor cycles modulo 4", () => {
    expect(optionColor(0)).toBe(OPTION_COLORS[0]);
    expect(optionColor(3)).toBe(OPTION_COLORS[3]);
    expect(optionColor(4)).toBe(OPTION_COLORS[0]);
  });
});
