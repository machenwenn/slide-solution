import { describe, expect, it } from "vitest";
import { graphicPlaybackUrl } from "./playback";

describe("graphic playback URL", () => {
  it("uses a static first frame only for GIF with reduced motion", () => {
    expect(graphicPlaybackUrl("/api/media/a", "image/gif", true)).toBe("/api/media/a?static=1");
    expect(graphicPlaybackUrl("/api/media/a?pin=123456", "image/gif", true))
      .toBe("/api/media/a?pin=123456&static=1");
    expect(graphicPlaybackUrl("/api/media/a", "image/gif", false)).toBe("/api/media/a");
    expect(graphicPlaybackUrl("/api/media/a", "image/png", true)).toBe("/api/media/a");
  });

  it("does not duplicate an existing static frame option", () => {
    expect(graphicPlaybackUrl("/api/media/a?static=1", "image/gif", true))
      .toBe("/api/media/a?static=1");
  });
});
