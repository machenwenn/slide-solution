import { describe, expect, it } from "vitest";

import { shuffleIndexes } from "./shared";

// Client-side per-participant display shuffle (correctorder / matchpairs):
// display-only, so randomness is fine — but it must always be a permutation.
describe("shuffleIndexes", () => {
  it("returns a permutation of 0..n-1 for various lengths", () => {
    for (const n of [0, 1, 2, 3, 10]) {
      const result = shuffleIndexes(n);
      expect([...result].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
    }
  });

  it("actually shuffles (not always the identity for n>=2)", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) seen.add(shuffleIndexes(5).join(","));
    expect(seen.size).toBeGreaterThan(1);
  });
});
