import sharp from "sharp";
import type { Metadata, OutputInfo, Sharp } from "sharp";
import { MediaServiceError } from "./lifecycle";

export interface ImagePipelineConfig {
  readonly maxInputBytes: number;
  readonly maxInputPixels: number;
  readonly maxOutputLongSide: number;
  readonly maxAnimationFrames: number;
}

export interface ProcessedImage {
  readonly data: Buffer;
  readonly width: number;
  readonly height: number;
  readonly mime: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  readonly size: number;
  readonly frames?: number;
  readonly delayMs?: readonly number[];
  readonly loop?: number;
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

type StaticFormat = keyof typeof formats;
type InputFormat = StaticFormat | "gif";

function isInputFormat(format: string | undefined): format is InputFormat {
  return format === "jpeg" || format === "png" || format === "webp" || format === "gif";
}

function frameHeight(metadata: Metadata): number {
  return metadata.pageHeight ?? metadata.height ?? 0;
}

function normalizedDelays(metadata: Metadata, pages: number): number[] {
  const delays = metadata.delay ?? [];
  const fallback = delays[delays.length - 1] ?? 0;
  return Array.from({ length: pages }, (_, index) => delays[index] ?? fallback);
}

function validGifSignature(bytes: Buffer): boolean {
  const signature = bytes.subarray(0, 6).toString("ascii");
  return signature === "GIF87a" || signature === "GIF89a";
}

function invalidOutput(): MediaServiceError {
  return new MediaServiceError("MEDIA_DECODE_FAILED", "Normalized image validation failed");
}

async function validateGifOutput(
  data: Buffer,
  info: OutputInfo,
  input: Metadata,
  config: ImagePipelineConfig,
  expectedPages: number,
): Promise<ProcessedImage> {
  const output = await sharp(data, {
    animated: true,
    pages: -1,
    limitInputPixels: config.maxInputPixels,
    limitInputChannels: 4,
    failOn: "error",
  }).metadata();
  const pages = output.pages ?? 1;
  const height = frameHeight(output);
  const width = output.width ?? 0;
  const pixels = width * height * pages;
  if (
    output.format !== "gif" ||
    pages !== expectedPages ||
    width !== info.width ||
    height !== (info.pageHeight ?? info.height) ||
    width <= 0 ||
    height <= 0 ||
    Math.max(width, height) > config.maxOutputLongSide ||
    !Number.isSafeInteger(pixels) ||
    pixels > config.maxInputPixels ||
    (input.hasAlpha && !output.hasAlpha)
  ) throw invalidOutput();
  if (pages > 1) {
    const inputDelays = normalizedDelays(input, pages);
    const outputDelays = normalizedDelays(output, pages);
    if (
      inputDelays.some((delay, index) => delay !== outputDelays[index]) ||
      (input.loop ?? null) !== (output.loop ?? null)
    ) throw invalidOutput();
  }
  return {
    data,
    width,
    height,
    mime: "image/gif",
    size: data.byteLength,
    frames: pages,
    delayMs: normalizedDelays(output, pages),
    loop: output.loop,
  };
}

async function decodeImage(bytes: Buffer, config: ImagePipelineConfig): Promise<ProcessedImage> {
  try {
    const input = sharp(bytes, {
      animated: true,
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
        "Only JPEG, PNG, WebP, and GIF images are supported",
      );
    }
    const pages = metadata.pages ?? 1;
    if (metadata.format !== "gif" && (
      pages > 1 ||
      (metadata.pageHeight !== undefined &&
        metadata.height !== undefined &&
        metadata.pageHeight < metadata.height)
    )) {
      throw new MediaServiceError("MEDIA_ANIMATED", "Animated images are only supported for GIF");
    }
    if (metadata.format === "gif" && !validGifSignature(bytes)) {
      throw new MediaServiceError("MEDIA_UNSUPPORTED_FORMAT", "Invalid GIF signature");
    }
    if (metadata.format === "gif" && pages > config.maxAnimationFrames) {
      throw new MediaServiceError(
        "MEDIA_ANIMATION_FRAMES_EXCEEDED",
        "The GIF frame count exceeds the limit",
      );
    }
    const width = metadata.width ?? 0;
    const height = frameHeight(metadata);
    const pixels = width * height * pages;
    if (
      width <= 0 ||
      height <= 0 ||
      !Number.isSafeInteger(pages) ||
      pages <= 0 ||
      !Number.isSafeInteger(pixels) ||
      pixels > config.maxInputPixels
    ) {
      throw new MediaServiceError("MEDIA_PIXELS_EXCEEDED", "Image pixel dimensions exceed the limit");
    }

    let pipeline = (metadata.format === "gif" ? input : input.rotate()).resize({
      width: config.maxOutputLongSide,
      height: config.maxOutputLongSide,
      fit: "inside",
      withoutEnlargement: true,
    });
    if (metadata.format === "gif") {
      pipeline = pipeline.gif({
        delay: metadata.delay,
        loop: metadata.loop,
        keepDuplicateFrames: true,
        interFrameMaxError: 0,
        interPaletteMaxError: 0,
      });
    } else {
      pipeline = formats[metadata.format].encode(pipeline);
    }
    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
    const outputHeight = info.pageHeight ?? info.height;
    if (
      info.format !== metadata.format ||
      info.width <= 0 ||
      outputHeight <= 0 ||
      Math.max(info.width, outputHeight) > config.maxOutputLongSide ||
      info.size <= 0 ||
      data.byteLength <= 0
    ) throw invalidOutput();
    if (metadata.format === "gif") {
      return await validateGifOutput(data, info, metadata, config, pages);
    }
    return {
      data,
      width: info.width,
      height: outputHeight,
      mime: formats[metadata.format].mime,
      size: data.byteLength,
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
