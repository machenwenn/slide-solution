import { describe, expect, it } from "vitest";
import { getMediaConfig } from "./config";

describe("media animation configuration", () => {
  it("defaults to 200 frames and accepts a positive custom bound", () => {
    expect(getMediaConfig({ NODE_ENV: "test" }).maxAnimationFrames).toBe(200);
    expect(getMediaConfig({
      NODE_ENV: "test",
      MEDIA_MAX_ANIMATION_FRAMES: "12",
    }).maxAnimationFrames).toBe(12);
  });

  it("rejects invalid frame bounds", () => {
    expect(() => getMediaConfig({
      NODE_ENV: "test",
      MEDIA_MAX_ANIMATION_FRAMES: "0",
    })).toThrow("MEDIA_MAX_ANIMATION_FRAMES");
    expect(() => getMediaConfig({
      NODE_ENV: "test",
      MEDIA_MAX_ANIMATION_FRAMES: "1.5",
    })).toThrow("MEDIA_MAX_ANIMATION_FRAMES");
  });
});
