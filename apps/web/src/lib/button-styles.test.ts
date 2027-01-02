import { describe, expect, it } from "vitest";
import { buttonClassName, buttonPositionClassName } from "../../../../packages/ui/src/button-styles";

describe("buttonPositionClassName", () => {
  it("adds a positioning container only when the caller has no base position", () => {
    expect(buttonPositionClassName("")).toBe("relative");
    expect(buttonPositionClassName("bg-primary")).toBe("relative");
    expect(buttonPositionClassName("min-[900px]:absolute")).toBe("relative");
    expect(buttonPositionClassName("after:absolute")).toBe("relative");
  });

  it("preserves base and important position utilities", () => {
    for (const className of ["absolute bottom-2", "fixed inset-0", "relative", "sticky top-0", "!absolute", "absolute!"]) {
      expect(buttonPositionClassName(className)).toBe("");
    }
  });
});

describe("buttonClassName", () => {
  it("keeps the extended hit area without overriding caller positioning", () => {
    const classes = buttonClassName({ size: "sm", className: "absolute bottom-2" }).split(/\s+/);
    expect(classes).toContain("absolute");
    expect(classes).not.toContain("relative");
    expect(classes).toContain("after:absolute");
    expect(classes).toContain("after:-inset-1");
  });
});
