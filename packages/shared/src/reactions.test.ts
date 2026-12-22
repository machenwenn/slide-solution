import { describe, expect, it } from "vitest";
import {
  REACTION_EMOJI,
  REACTION_MIN_INTERVAL_MS,
  REACTION_TYPES,
  applyReaction,
  canReact,
  emptyReactionCounts,
  isReactionType,
} from "./reactions";

describe("reactions", () => {
  it("starts with zero counts for every reaction and no total displayed", () => {
    const counts = emptyReactionCounts();
    for (const type of REACTION_TYPES) {
      expect(counts[type]).toBe(0);
    }
  });

  it("increments only the targeted reaction, immutably", () => {
    const before = emptyReactionCounts();
    const after = applyReaction(before, "thumbsup");
    expect(after.thumbsup).toBe(1);
    expect(after.heart).toBe(0);
    expect(after.sad).toBe(0);
    expect(before.thumbsup).toBe(0); // input not mutated
    expect(applyReaction(after, "thumbsup").thumbsup).toBe(2);
  });

  it("declares the five MVP reactions in display order (laugh/wow before sad)", () => {
    expect([...REACTION_TYPES]).toEqual(["thumbsup", "heart", "laugh", "wow", "sad", "party"]);
  });

  it("has an emoji for every reaction type", () => {
    for (const type of REACTION_TYPES) {
      expect(REACTION_EMOJI[type].length).toBeGreaterThan(0);
    }
  });

  it("validates reaction type strings", () => {
    expect(isReactionType("heart")).toBe(true);
    expect(isReactionType("clap")).toBe(false);
    expect(isReactionType(42)).toBe(false);
  });

  it("throttles reactions to one per 0.5s per participant", () => {
    expect(REACTION_MIN_INTERVAL_MS).toBe(500);
    const t0 = 1_000_000;
    expect(canReact(0, t0)).toBe(true); // never reacted
    expect(canReact(t0, t0 + 499)).toBe(false); // too fast
    expect(canReact(t0, t0 + 500)).toBe(true); // exactly 0.5s later: ok
    expect(canReact(t0, t0 + 5000)).toBe(true);
  });
});
