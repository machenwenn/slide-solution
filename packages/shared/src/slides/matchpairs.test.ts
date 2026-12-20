import { describe, expect, it } from "vitest";
import { placeMatch } from "./matchpairs";

describe("placeMatch (matchpairs player reducer)", () => {
  it("places an answer on an empty prompt", () => {
    const next = placeMatch([null, null, null], 0, 2);
    expect(next).toEqual([2, null, null]);
  });

  it("evicts the previous occupant when the target prompt is occupied — no answer lost, never two on one prompt", () => {
    // answer 1 already on prompt 0; placing answer 0 on prompt 0 evicts answer 1
    const next = placeMatch([null, 0, null], 0, 0);
    expect(next).toEqual([0, null, null]);
    expect(new Set(next.filter((m) => m !== null)).size).toBe(
      next.filter((m) => m !== null).length,
    );
  });

  it("supports swapping two associations via two placements", () => {
    let m = placeMatch([null, null], 0, 0);
    m = placeMatch(m, 1, 1);
    expect(m).toEqual([0, 1]);
    // now move answer 0 onto prompt 1: answer 1 is evicted, answer 0 takes prompt 1
    m = placeMatch(m, 0, 1);
    expect(m).toEqual([1, null]);
  });

  it("does not mutate the input", () => {
    const before = [null, 1, null];
    placeMatch(before, 2, 1);
    expect(before).toEqual([null, 1, null]);
  });
});
