import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { DecodeLimiter, processImage } from "./image-pipeline";
import { MediaServiceError } from "./lifecycle";

const config = { maxInputBytes: 10 * 1024 * 1024, maxInputPixels: 24_000_000, maxOutputLongSide: 256 };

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

  it("rejects SVG, truncated data, animation, and excess pixels", async () => {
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
