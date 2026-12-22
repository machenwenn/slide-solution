import { describe, expect, it } from "vitest";

import { musicForPhase, SESSION_AUDIO } from "./audio";
import type { SessionPhase } from "./session";

const answerableTypes = [
  "pickanswer",
  "poll",
  "wordcloud",
  "opentext",
  "truefalse",
  "shortanswer",
  "correctorder",
  "matchpairs",
] as const;

describe("musicForPhase", () => {
  it("loops lobby music in the lobby phase", () => {
    expect(musicForPhase("lobby")).toEqual({ url: SESSION_AUDIO.lobby, loop: true });
  });

  it("loops the tense track for answerable slides in show", () => {
    for (const slideType of answerableTypes) {
      expect(musicForPhase("show", slideType, 30_000)).toEqual({
        url: SESSION_AUDIO.slide,
        loop: true,
      });
    }
  });

  it("selects the slide loop above five seconds, including the maximum duration", () => {
    for (const remainingMs of [5001, 300_000]) {
      expect(musicForPhase("show", "pickanswer", remainingMs)).toEqual({
        url: SESSION_AUDIO.slide,
        loop: true,
      });
    }
  });

  it("selects the countdown with the exact position at the lower boundaries", () => {
    const cases = [
      { remainingMs: 5000, offsetSeconds: 0 },
      { remainingMs: 4999, offsetSeconds: 0.001 },
      { remainingMs: 2300, offsetSeconds: 2.7 },
      { remainingMs: 1, offsetSeconds: 4.999 },
    ];
    for (const { remainingMs, offsetSeconds } of cases) {
      const selection = musicForPhase("show", "pickanswer", remainingMs);
      expect(selection?.url).toBe(SESSION_AUDIO.countdown);
      expect(selection?.loop).toBe(false);
      expect(selection?.offsetSeconds).toBeCloseTo(offsetSeconds, 9);
    }
  });

  it("is silent at expiry, beyond expiry, or without a reliable deadline", () => {
    for (const remainingMs of [0, -1, null]) {
      expect(musicForPhase("show", "pickanswer", remainingMs)).toBeNull();
    }
    expect(musicForPhase("show", "poll", null)).toBeNull();
  });

  it("is silent for content, spinner, unknown, or missing slides in show", () => {
    for (const slideType of ["content", "spinner", "unknown", null]) {
      expect(musicForPhase("show", slideType, 30_000)).toBeNull();
    }
  });

  it("is silent in locked regardless of the slide and previous countdown state", () => {
    for (const slideType of [...answerableTypes, "content", "leaderboard", null]) {
      for (const remainingMs of [8000, 1800]) {
        expect(musicForPhase("locked", slideType, remainingMs)).toBeNull();
      }
    }
  });

  it("maps reveal to a one-shot jingle", () => {
    expect(musicForPhase("reveal", "pickanswer")).toEqual({
      url: SESSION_AUDIO.reveal,
      loop: false,
    });
  });

  it("loops the victory track on the final leaderboard phase", () => {
    expect(musicForPhase("leaderboard")).toEqual({
      url: SESSION_AUDIO.leaderboard,
      loop: true,
    });
  });

  it("prioritizes a leaderboard slide in show but not in locked", () => {
    expect(musicForPhase("show", "leaderboard", 30_000)).toEqual({
      url: SESSION_AUDIO.leaderboard,
      loop: true,
    });
    expect(musicForPhase("locked", "leaderboard", 2300)).toBeNull();
  });

  it("keeps phase-specific tracks independent of the slide type", () => {
    expect(musicForPhase("lobby", "leaderboard")).toEqual({
      url: SESSION_AUDIO.lobby,
      loop: true,
    });
    expect(musicForPhase("reveal", "content")).toEqual({
      url: SESSION_AUDIO.reveal,
      loop: false,
    });
    expect(musicForPhase("leaderboard", "content")).toEqual({
      url: SESSION_AUDIO.leaderboard,
      loop: true,
    });
  });

  it("is silent once the session has ended", () => {
    expect(musicForPhase("ended")).toBeNull();
  });

  it("covers every session phase", () => {
    const phases: SessionPhase[] = [
      "lobby",
      "show",
      "locked",
      "reveal",
      "leaderboard",
      "ended",
    ];
    for (const phase of phases) {
      expect(musicForPhase(phase)).not.toBeUndefined();
    }
  });

  it("declares the five-second countdown track", () => {
    expect(SESSION_AUDIO.countdown).toBe("/audio/countdown-5s.wav");
    expect(Object.keys(SESSION_AUDIO)).toHaveLength(5);
  });

  it("points at self-hosted URLs only (own origin, no external CDN)", () => {
    for (const url of Object.values(SESSION_AUDIO)) {
      expect(url.startsWith("/audio/")).toBe(true);
      expect(url.includes("://")).toBe(false);
    }
  });
});
