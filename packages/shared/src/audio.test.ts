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
      expect(musicForPhase("show", slideType)).toEqual({
        url: SESSION_AUDIO.slide,
        loop: true,
      });
    }
  });

  it("is silent for content, spinner, unknown, or missing slides in show", () => {
    for (const slideType of ["content", "spinner", "unknown", null]) {
      expect(musicForPhase("show", slideType)).toBeNull();
    }
  });

  it("is silent in locked regardless of the slide", () => {
    for (const slideType of [...answerableTypes, "content", "leaderboard", null]) {
      expect(musicForPhase("locked", slideType)).toBeNull();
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
    expect(musicForPhase("show", "leaderboard")).toEqual({
      url: SESSION_AUDIO.leaderboard,
      loop: true,
    });
    expect(musicForPhase("locked", "leaderboard")).toBeNull();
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
