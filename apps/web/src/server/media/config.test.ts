import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getMediaConfig } from "./config";
import { getMediaLibraryCapabilities } from "./library/capabilities";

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

  it("exposes the effective picker capabilities without internal configuration", () => {
    const config = getMediaConfig({
      NODE_ENV: "test",
      MEDIA_MAX_INPUT_BYTES: "123456",
      MEDIA_MAX_ANIMATION_FRAMES: "12",
    });
    expect(getMediaLibraryCapabilities(config)).toEqual({
      acceptedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
      acceptedExtensions: [".png", ".jpg", ".jpeg", ".webp", ".gif"],
      maxInputBytes: 123456,
      maxAnimationFrames: 12,
    });
  });
});

describe("private media nginx configuration", () => {
  it("has no public media alias and bounds the import route to 11 MiB", () => {
    const nginx = readFileSync(
      new URL("../../../../../deploy/nginx/slide-solution.conf", import.meta.url),
      "utf8",
    );
    expect(nginx).not.toContain("location /media/");
    expect(nginx).not.toContain("alias /srv/slide-solution/media/");
    expect(nginx).toContain("location = /api/media");
    expect(nginx).toContain("client_max_body_size 11m");
  });
});
