import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { MediaDerivativeService, type MediaDerivativeServiceConfig } from "./derivative-service";
import { MediaStorage } from "./storage";
import { animatedGif } from "./testing/gif-fixtures";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "slide-derivatives-"));
  directories.push(directory);
  const input = await animatedGif(640, 320);
  const storage = new MediaStorage(directory);
  await storage.writeAtomic("animated.gif", input);
  const config: MediaDerivativeServiceConfig = {
    storageDir: directory,
    maxInputPixels: 24_000_000,
    maxOutputLongSide: 2560,
    maxDecodeConcurrency: 2,
  };
  return { storage, config, input };
}

describe("MediaDerivativeService", () => {
  it("creates static WebP thumbnails and frames without changing the animated original", async () => {
    const { storage, config, input } = await fixture();
    const service = new MediaDerivativeService(config);
    const thumbnail = await service.read("animated.gif", "image/gif", {
      kind: "thumbnail",
      width: 320,
    });
    expect(thumbnail).toMatchObject({
      mime: "image/webp",
      width: 320,
      height: 160,
      size: thumbnail.data.byteLength,
    });
    expect((await sharp(thumbnail.data).metadata()).format).toBe("webp");
    const staticFrame = await service.read("animated.gif", "image/gif", { kind: "static" });
    expect(staticFrame).toMatchObject({ width: 640, height: 320, mime: "image/webp" });
    expect((await sharp(staticFrame.data, { animated: true }).metadata()).pages ?? 1).toBe(1);
    expect(await storage.read("animated.gif")).toEqual(input);
    expect((await sharp(input, { animated: true }).metadata()).pages).toBe(3);
    expect(await service.read("animated.gif", "image/gif", {
      kind: "thumbnail",
      width: 320,
    })).toBe(thumbnail);
  });

  it("deduplicates concurrent work and evicts least recently used entries", async () => {
    const { config } = await fixture();
    const service = new MediaDerivativeService(config, 2, 1024 * 1024);
    const options = { kind: "thumbnail", width: 320 } as const;
    const [first, concurrent] = await Promise.all([
      service.read("animated.gif", "image/gif", options),
      service.read("animated.gif", "image/gif", options),
    ]);
    expect(concurrent).toBe(first);
    await service.read("animated.gif", "image/gif", { kind: "static" });
    await service.read("animated.gif", "image/gif", { kind: "thumbnail", width: 160 });
    expect(await service.read("animated.gif", "image/gif", options)).not.toBe(first);
  });

  it("rejects invalid derivative dimensions", async () => {
    const { config } = await fixture();
    const service = new MediaDerivativeService(config);
    await expect(service.read("animated.gif", "image/gif", {
      kind: "thumbnail",
      width: 0,
    })).rejects.toMatchObject({ code: "MEDIA_INVALID_INPUT" });
  });
});
