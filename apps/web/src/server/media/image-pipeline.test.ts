import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { DecodeLimiter, processImage } from "./image-pipeline";
import { MediaServiceError } from "./lifecycle";
import { animatedGif, joinGif, solidFrame } from "./testing/gif-fixtures";

const config = {
  maxInputBytes: 10 * 1024 * 1024,
  maxInputPixels: 24_000_000,
  maxOutputLongSide: 256,
  maxAnimationFrames: 200,
};

async function png(width = 64, height = 32) {
  return sharp({
    create: { width, height, channels: 4, background: { r: 20, g: 40, b: 60, alpha: 0.5 } },
  })
    .png()
    .toBuffer();
}

function webpChunk(id: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(id, 0, 4, "ascii");
  header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

async function animatedWebp(): Promise<Buffer> {
  const still = await sharp({
    create: { width: 16, height: 16, channels: 4, background: "red" },
  })
    .webp()
    .toBuffer();
  const vp8x = Buffer.alloc(10);
  vp8x[0] = 2;
  vp8x.writeUIntLE(15, 4, 3);
  vp8x.writeUIntLE(15, 7, 3);
  const animation = Buffer.alloc(6);
  const frameHeader = Buffer.alloc(16);
  frameHeader.writeUIntLE(15, 6, 3);
  frameHeader.writeUIntLE(15, 9, 3);
  frameHeader.writeUIntLE(100, 12, 3);
  const frame = webpChunk("ANMF", Buffer.concat([frameHeader, still.subarray(12)]));
  const body = Buffer.concat([
    Buffer.from("WEBP"),
    webpChunk("VP8X", vp8x),
    webpChunk("ANIM", animation),
    frame,
    frame,
  ]);
  const header = Buffer.alloc(8);
  header.write("RIFF", 0, 4, "ascii");
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

describe("image pipeline", () => {
  it("normalizes dimensions without upscaling and preserves PNG transparency", async () => {
    const small = await processImage(await png(64, 32), config, new DecodeLimiter(1));
    expect(small).toMatchObject({ width: 64, height: 32, mime: "image/png" });
    expect((await sharp(small.data).metadata()).hasAlpha).toBe(true);

    const large = await processImage(await png(600, 300), config, new DecodeLimiter(1));
    expect(large).toMatchObject({ width: 256, height: 128, mime: "image/png" });
  });

  it("applies EXIF orientation before reading output dimensions", async () => {
    const oriented = await sharp({ create: { width: 80, height: 40, channels: 3, background: "red" } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const result = await processImage(oriented, config, new DecodeLimiter(1));
    expect(result).toMatchObject({ width: 40, height: 80, mime: "image/jpeg" });
    expect((await sharp(result.data).metadata()).orientation).toBeUndefined();
  });

  it("accepts static WebP and rejects input above the byte bound", async () => {
    const staticWebp = await sharp({
      create: { width: 64, height: 32, channels: 4, background: { r: 20, g: 40, b: 60, alpha: 0.5 } },
    })
      .webp()
      .toBuffer();
    const result = await processImage(staticWebp, config, new DecodeLimiter(1));
    expect(result).toMatchObject({ width: 64, height: 32, mime: "image/webp" });

    await expect(
      processImage(Buffer.alloc(17), { ...config, maxInputBytes: 16 }, new DecodeLimiter(1)),
    ).rejects.toMatchObject({ code: "MEDIA_TOO_LARGE" });
  });

  it("rejects SVG, truncated data, animated WebP, and excess pixels", async () => {
    await expect(
      processImage(
        Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"></svg>"),
        config,
        new DecodeLimiter(1),
      ),
    ).rejects.toMatchObject({ code: "MEDIA_UNSUPPORTED_FORMAT" });
    await expect(processImage(Buffer.from("not an image"), config, new DecodeLimiter(1))).rejects.toThrow(
      MediaServiceError,
    );

    await expect(processImage(await animatedWebp(), config, new DecodeLimiter(1))).rejects.toMatchObject({
      code: "MEDIA_ANIMATED",
    });

    await expect(
      processImage(await png(100, 100), { ...config, maxInputPixels: 9_999 }, new DecodeLimiter(1)),
    ).rejects.toMatchObject({ code: "MEDIA_PIXELS_EXCEEDED" });
  });

  it("accepts a valid file at the exact byte limit and rejects one additional byte", async () => {
    const valid = await png();
    const atLimit = Buffer.concat([valid, Buffer.alloc(config.maxInputBytes - valid.byteLength)]);
    await expect(processImage(atLimit, config, new DecodeLimiter(1))).resolves.toMatchObject({
      mime: "image/png",
    });
    await expect(processImage(
      Buffer.concat([atLimit, Buffer.alloc(1)]),
      config,
      new DecodeLimiter(1),
    )).rejects.toMatchObject({ code: "MEDIA_TOO_LARGE" });
  });

  it("accepts a static GIF with frame-based descriptor dimensions", async () => {
    const input = await joinGif([await solidFrame(64, 32, "red")], [0]);
    const result = await processImage(input, config, new DecodeLimiter(1));
    expect(result).toMatchObject({
      width: 64,
      height: 32,
      mime: "image/gif",
      frames: 1,
      size: result.data.byteLength,
    });
    const metadata = await sharp(result.data, { animated: true }).metadata();
    expect(metadata).toMatchObject({ format: "gif", pages: 1, height: 32, width: 64 });
    expect(metadata.pageHeight ?? metadata.height).toBe(32);
  });

  it("preserves distinct animated frames, delays, and loop metadata", async () => {
    const result = await processImage(await animatedGif(), config, new DecodeLimiter(1));
    expect(result).toMatchObject({
      width: 64,
      height: 32,
      mime: "image/gif",
      frames: 3,
      delayMs: [40, 80, 120],
      loop: 0,
    });
    const metadata = await sharp(result.data, { animated: true, pages: -1 }).metadata();
    expect(metadata).toMatchObject({
      format: "gif",
      width: 64,
      height: 96,
      pageHeight: 32,
      pages: 3,
      delay: [40, 80, 120],
      loop: 0,
    });
    const colors: string[] = [];
    for (let page = 0; page < 3; page += 1) {
      const pixel = await sharp(result.data, { animated: true, page, pages: 1 })
        .raw()
        .toBuffer();
      colors.push(pixel.subarray(0, 4).toString("hex"));
    }
    expect(new Set(colors).size).toBe(3);
  });

  it("resizes every frame without using the animation strip height as the descriptor", async () => {
    const result = await processImage(
      await animatedGif(),
      { ...config, maxOutputLongSide: 32 },
      new DecodeLimiter(1),
    );
    expect(result).toMatchObject({ width: 32, height: 16, frames: 3, delayMs: [40, 80, 120] });
    const metadata = await sharp(result.data, { animated: true, pages: -1 }).metadata();
    expect(metadata).toMatchObject({ width: 32, height: 48, pageHeight: 16, pages: 3 });
  });

  it("preserves GIF transparency", async () => {
    const input = await joinGif(await Promise.all([
      solidFrame(16, 16, { r: 0, g: 0, b: 0, alpha: 0 }),
      solidFrame(16, 16, "red"),
      solidFrame(16, 16, "blue"),
    ]));
    const result = await processImage(input, config, new DecodeLimiter(1));
    const metadata = await sharp(result.data, { animated: true, pages: -1 }).metadata();
    expect(metadata.hasAlpha).toBe(true);
    const firstFrame = await sharp(result.data, { animated: true, page: 0, pages: 1 })
      .raw()
      .toBuffer();
    expect(firstFrame[3]).toBe(0);
  });

  it("enforces cumulative pixels, frame count, and real GIF decoding", async () => {
    const input = await animatedGif();
    await expect(processImage(
      input,
      { ...config, maxAnimationFrames: 2 },
      new DecodeLimiter(1),
    )).rejects.toMatchObject({ code: "MEDIA_ANIMATION_FRAMES_EXCEEDED" });
    await expect(processImage(
      input,
      { ...config, maxInputPixels: 64 * 32 * 3 - 1 },
      new DecodeLimiter(1),
    )).rejects.toMatchObject({ code: "MEDIA_PIXELS_EXCEEDED" });
    await expect(processImage(
      input,
      { ...config, maxInputPixels: 64 * 32 * 3 },
      new DecodeLimiter(1),
    )).resolves.toMatchObject({ frames: 3 });
    await expect(processImage(
      input.subarray(0, 20),
      config,
      new DecodeLimiter(1),
    )).rejects.toThrow(MediaServiceError);
  });

  it("bounds concurrent decodes and releases capacity after failure", async () => {
    const limiter = new DecodeLimiter(2);
    let active = 0;
    let maximum = 0;
    const operation = async () => {
      active += 1;
      maximum = Math.max(maximum, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
    };
    await Promise.all(Array.from({ length: 6 }, () => limiter.run(operation)));
    expect(maximum).toBe(2);
    await expect(limiter.run(() => Promise.reject(new Error("failed")))).rejects.toThrow("failed");
    await limiter.run(operation);
  });
});
