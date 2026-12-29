import { describe, expect, it } from "vitest";
import {
  canJoinSession,
  ENDED_SESSION_GRACE_MS,
  isEndedSessionViewable,
  isSessionStale,
  LOBBY_STALE_MS,
  maskSlideData,
  RUNNING_STALE_MS,
} from "./session";
import type { PickAnswerSlideData, ContentSlideData } from "../slides";

const pickAnswer: PickAnswerSlideData = {
  type: "pickanswer",
  title: "Q1",
  question: "2+2?",
  options: ["3", "4"],
  correctIndex: 1,
};

const content: ContentSlideData = { type: "content", title: "Intro", body: "hello" };

describe("maskSlideData", () => {
  it("hides correctIndex before the reveal", () => {
    for (const phase of ["lobby", "show", "locked"] as const) {
      const masked = maskSlideData(pickAnswer, phase) as Record<string, unknown>;
      expect(masked).not.toHaveProperty("correctIndex");
      expect(masked).not.toHaveProperty("correctIndexes");
      expect(masked.options).toEqual(["3", "4"]);
    }
  });

  it("reveals correctIndex from the reveal phase on", () => {
    for (const phase of ["reveal", "leaderboard", "ended"] as const) {
      const masked = maskSlideData(pickAnswer, phase) as Record<string, unknown>;
      expect(masked.correctIndex).toBe(1);
      expect(masked.correctIndexes).toEqual([1]);
    }
  });

  it("masks ALL correct answers of a multi-correct slide before reveal", () => {
    const multi: PickAnswerSlideData = {
      type: "pickanswer",
      title: "Q1",
      question: "even?",
      options: ["1", "2", "3", "4"],
      correctIndexes: [1, 3],
    };
    const masked = maskSlideData(multi, "show") as Record<string, unknown>;
    expect(masked).not.toHaveProperty("correctIndex");
    expect(masked).not.toHaveProperty("correctIndexes");
    const revealed = maskSlideData(multi, "reveal") as Record<string, unknown>;
    expect(revealed.correctIndexes).toEqual([1, 3]);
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

describe("isEndedSessionViewable", () => {
  const now = 1_000_000_000_000;

  it("treats a null endedAt (end not persisted yet) as viewable", () => {
    expect(isEndedSessionViewable(null, now)).toBe(true);
  });

  it("viewable right at endedAt and up to the grace boundary", () => {
    expect(isEndedSessionViewable(now, now)).toBe(true);
    expect(isEndedSessionViewable(now - ENDED_SESSION_GRACE_MS, now)).toBe(true);
    expect(isEndedSessionViewable(now - ENDED_SESSION_GRACE_MS - 1, now)).toBe(false);
  });

  it("not viewable after the grace window", () => {
    expect(isEndedSessionViewable(now - ENDED_SESSION_GRACE_MS - 1, now)).toBe(false);
    expect(isEndedSessionViewable(now - 24 * 60 * 60 * 1000, now)).toBe(false);
  });

  it("accepts a custom grace window (used by the smoke test)", () => {
    expect(isEndedSessionViewable(now - 2000, now, 3000)).toBe(true);
    expect(isEndedSessionViewable(now - 4000, now, 3000)).toBe(false);
  });
});

describe("isSessionStale", () => {
  const now = 1_000_000_000_000;

  it("never reaps an ended session", () => {
    expect(
      isSessionStale({ status: "ended", createdAt: now - 100 * LOBBY_STALE_MS, startedAt: null }, now),
    ).toBe(false);
  });

  it("reaps a lobby older than 2 h", () => {
    expect(
      isSessionStale({ status: "lobby", createdAt: now - LOBBY_STALE_MS, startedAt: null }, now),
    ).toBe(true);
    expect(
      isSessionStale({ status: "lobby", createdAt: now - LOBBY_STALE_MS + 1, startedAt: null }, now),
    ).toBe(false);
  });

  it("reaps a running session only after 12 h from startedAt", () => {
    const createdAt = now - 20 * 60 * 60 * 1000;
    expect(
      isSessionStale({ status: "running", createdAt, startedAt: now - RUNNING_STALE_MS }, now),
    ).toBe(true);
    expect(
      isSessionStale({ status: "running", createdAt, startedAt: now - RUNNING_STALE_MS + 1 }, now),
    ).toBe(false);
  });

  it("ages a running session from createdAt when startedAt was never persisted", () => {
    expect(
      isSessionStale({ status: "running", createdAt: now - RUNNING_STALE_MS, startedAt: null }, now),
    ).toBe(true);
  });
});
