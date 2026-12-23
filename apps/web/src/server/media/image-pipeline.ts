import sharp from "sharp";
import type { Sharp } from "sharp";
import { MediaServiceError } from "./lifecycle";

export interface ImagePipelineConfig {
  readonly maxInputBytes: number;
  readonly maxInputPixels: number;
  readonly maxOutputLongSide: number;
}

export interface ProcessedImage {
  readonly data: Buffer;
  readonly width: number;
  readonly height: number;
  readonly mime: "image/jpeg" | "image/png" | "image/webp";
  readonly size: number;
}

interface Waiter {
  readonly resolve: () => void;
}

export class DecodeLimiter {
  private active = 0;
  private readonly waiters: Waiter[] = [];

  constructor(private readonly maximum: number) {
    if (!Number.isSafeInteger(maximum) || maximum < 1) {
      throw new RangeError("Decode concurrency must be a positive integer");
    }
  }

  async run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.active >= this.maximum) {
      await new Promise<void>((resolve) => this.waiters.push({ resolve }));
    }
    this.active += 1;
    try {
      return await operation();
    } finally {
      this.active -= 1;
      this.waiters.shift()?.resolve();
    }
  }
}

const formats = {
  jpeg: { mime: "image/jpeg", encode: (pipeline: Sharp) => pipeline.jpeg({ quality: 85, mozjpeg: true }) },
  png: { mime: "image/png", encode: (pipeline: Sharp) => pipeline.png({ compressionLevel: 9 }) },
  webp: { mime: "image/webp", encode: (pipeline: Sharp) => pipeline.webp({ quality: 85, alphaQuality: 100 }) },
} as const;

type InputFormat = keyof typeof formats;

function isInputFormat(format: string | undefined): format is InputFormat {
  return format === "jpeg" || format === "png" || format === "webp";
}

async function decodeImage(bytes: Buffer, config: ImagePipelineConfig): Promise<ProcessedImage> {
  try {
    const input = sharp(bytes, {
      limitInputPixels: config.maxInputPixels,
      limitInputChannels: 4,
      sequentialRead: true,
      failOn: "error",
      pages: -1,
    });
    const metadata = await input.metadata();
    if (!isInputFormat(metadata.format)) {
      throw new MediaServiceError(
        "MEDIA_UNSUPPORTED_FORMAT",
        "Only static JPEG, PNG, and WebP images are supported",
      );
    }
    if (
      (metadata.pages ?? 1) > 1 ||
      (metadata.pageHeight !== undefined &&
        metadata.height !== undefined &&
        metadata.pageHeight < metadata.height)
    ) {
      throw new MediaServiceError("MEDIA_ANIMATED", "Animated images are not supported");
    }
    const width = metadata.width ?? 0;
    const height = metadata.height ?? 0;
    if (width <= 0 || height <= 0 || width * height > config.maxInputPixels) {
      throw new MediaServiceError("MEDIA_PIXELS_EXCEEDED", "Image pixel dimensions exceed the limit");
    }

    let pipeline = input
      .rotate()
      .resize({
        width: config.maxOutputLongSide,
        height: config.maxOutputLongSide,
        fit: "inside",
        withoutEnlargement: true,
      });
    pipeline = formats[metadata.format].encode(pipeline);
    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
    if (
      info.format !== metadata.format ||
      info.width <= 0 ||
      info.height <= 0 ||
      Math.max(info.width, info.height) > config.maxOutputLongSide ||
      info.size <= 0
    ) {
      throw new MediaServiceError("MEDIA_DECODE_FAILED", "Normalized image validation failed");
    }
    return {
      data,
      width: info.width,
      height: info.height,
      mime: formats[metadata.format].mime,
      size: info.size,
    };
  } catch (error) {
    if (error instanceof MediaServiceError) throw error;
    const message = error instanceof Error ? error.message : "";
    if (message.toLowerCase().includes("pixel limit")) {
      throw new MediaServiceError("MEDIA_PIXELS_EXCEEDED", "Image pixel dimensions exceed the limit");
    }
    throw new MediaServiceError("MEDIA_DECODE_FAILED", "Image decoding failed");
  }
}

export async function processImage(
  input: Uint8Array,
  config: ImagePipelineConfig,
  limiter: DecodeLimiter,
): Promise<ProcessedImage> {
  if (input.byteLength === 0) {
    throw new MediaServiceError("MEDIA_INVALID_INPUT", "The uploaded file is empty");
  }
  if (input.byteLength > config.maxInputBytes) {
    throw new MediaServiceError("MEDIA_TOO_LARGE", "The uploaded file exceeds the size limit");
  }
  return limiter.run(() => decodeImage(Buffer.from(input), config));
}
