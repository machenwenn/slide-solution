import { describe, expect, it } from "vitest";

import { musicForPhase, SESSION_AUDIO } from "./audio";
import type { SessionPhase } from "./session";

describe("musicForPhase", () => {
  it("loops lobby music in the lobby phase", () => {
    expect(musicForPhase("lobby")).toEqual({ url: SESSION_AUDIO.lobby, loop: true });
  });

  it("loops the tense slide track while a slide is shown or locked", () => {
    for (const phase of ["show", "locked"] as const) {
      expect(musicForPhase(phase)).toEqual({ url: SESSION_AUDIO.slide, loop: true });
    }
  });

  it("plays the reveal jingle once (no loop) in the reveal phase", () => {
    expect(musicForPhase("reveal")).toEqual({ url: SESSION_AUDIO.reveal, loop: false });
  });

  it("loops the victory track on the final leaderboard phase", () => {
    expect(musicForPhase("leaderboard")).toEqual({
      url: SESSION_AUDIO.leaderboard,
      loop: true,
    });
  });

  it("loops the victory track on a leaderboard slide shown mid-deck (phase show)", () => {
    expect(musicForPhase("show", "leaderboard")).toEqual({
      url: SESSION_AUDIO.leaderboard,
      loop: true,
    });
    expect(musicForPhase("locked", "leaderboard")).toEqual({
      url: SESSION_AUDIO.leaderboard,
      loop: true,
    });
  });

  it("ignores the slide type outside show/locked (e.g. reveal jingle on a quiz)", () => {
    expect(musicForPhase("reveal", "pickanswer")).toEqual({ url: SESSION_AUDIO.reveal, loop: false });
    expect(musicForPhase("show", "pickanswer")).toEqual({ url: SESSION_AUDIO.slide, loop: true });
    expect(musicForPhase("lobby", "leaderboard")).toEqual({ url: SESSION_AUDIO.lobby, loop: true });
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
