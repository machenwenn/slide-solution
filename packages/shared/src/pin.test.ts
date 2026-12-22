import { describe, expect, it } from "vitest";

import { isValidPin, pinFromSearchParam } from "./pin";

describe("isValidPin", () => {
  it("accepts exactly 6 ASCII digits, leading zero included", () => {
    expect(isValidPin("123456")).toBe(true);
    expect(isValidPin("012345")).toBe(true);
    expect(isValidPin("000000")).toBe(true);
  });

  it("rejects wrong length, non-digits, empty and padded values", () => {
    for (const bad of ["12345", "1234567", "ABCDEF", "12AB56", "", " 123456", "123456 ", "１２３４５６"]) {
      expect(isValidPin(bad)).toBe(false);
    }
  });
});

describe("pinFromSearchParam", () => {
  it("prefills only exact 6-digit values", () => {
    expect(pinFromSearchParam("123456")).toBe("123456");
    expect(pinFromSearchParam("012345")).toBe("012345");
  });

  it("returns empty for any other value or a missing param", () => {
    for (const bad of ["12345", "1234567", "ABCDEF", "12AB56", ""]) {
      expect(pinFromSearchParam(bad)).toBe("");
    }
    expect(pinFromSearchParam(null)).toBe("");
  });
});
