import { createHash } from "node:crypto";
import sharp from "sharp";
import { DecodeLimiter } from "./image-pipeline";
import { MediaServiceError } from "./lifecycle";
import { MediaStorage } from "./storage";

export type MediaDerivativeOptions =
  | { readonly kind: "thumbnail"; readonly width: number }
  | { readonly kind: "static" };

export interface MediaDerivative {
  readonly data: Buffer;
  readonly mime: "image/webp";
  readonly width: number;
  readonly height: number;
  readonly size: number;
}

export interface MediaDerivativeServiceConfig {
  readonly storageDir: string;
  readonly maxInputPixels: number;
  readonly maxOutputLongSide: number;
  readonly maxDecodeConcurrency: number;
}

interface CacheEntry {
  readonly value: MediaDerivative;
}

async function createDerivative(
  bytes: Buffer,
  mime: string,
  options: MediaDerivativeOptions,
  config: MediaDerivativeServiceConfig,
): Promise<MediaDerivative> {
  try {
    const input = sharp(bytes, {
      page: 0,
      pages: 1,
      limitInputPixels: config.maxInputPixels,
      limitInputChannels: 4,
      failOn: "error",
    });
    const metadata = await input.metadata();
    const maximum = options.kind === "thumbnail" ? options.width : config.maxOutputLongSide;
    if (!Number.isSafeInteger(maximum) || maximum <= 0) {
      throw new MediaServiceError("MEDIA_INVALID_INPUT", "Invalid derivative dimensions");
    }
    const pipeline = (metadata.format === "gif" || mime === "image/gif" ? input : input.rotate())
      .resize({
        width: maximum,
        height: maximum,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 80, alphaQuality: 100 });
    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
    if (
      info.format !== "webp" ||
      info.width <= 0 ||
      info.height <= 0 ||
      Math.max(info.width, info.height) > maximum ||
      data.byteLength <= 0
    ) {
      throw new MediaServiceError("MEDIA_DECODE_FAILED", "Derivative validation failed");
    }
    return {
      data,
      mime: "image/webp",
      width: info.width,
      height: info.height,
      size: data.byteLength,
    };
  } catch (error) {
    if (error instanceof MediaServiceError) throw error;
    const message = error instanceof Error ? error.message : "";
    if (message.toLowerCase().includes("pixel limit")) {
      throw new MediaServiceError("MEDIA_PIXELS_EXCEEDED", "Image pixel dimensions exceed the limit");
    }
    throw new MediaServiceError("MEDIA_DECODE_FAILED", "Image derivative failed");
  }
}

export class MediaDerivativeService {
  private readonly storage: MediaStorage;
  private readonly limiter: DecodeLimiter;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly pending = new Map<string, Promise<MediaDerivative>>();
  private cachedBytes = 0;

  constructor(
    private readonly config: MediaDerivativeServiceConfig,
    private readonly cacheEntries = 128,
    private readonly cacheByteLimit = 32 * 1024 * 1024,
  ) {
    this.storage = new MediaStorage(config.storageDir);
    this.limiter = new DecodeLimiter(config.maxDecodeConcurrency);
  }

  async read(
    storageKey: string,
    mime: string,
    options: MediaDerivativeOptions,
  ): Promise<MediaDerivative> {
    const key = createHash("sha256")
      .update(storageKey)
      .update("\0")
      .update(mime)
      .update("\0")
      .update(JSON.stringify(options))
      .digest("hex");
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached.value;
    }
    const existing = this.pending.get(key);
    if (existing) return existing;
    const operation = this.limiter.run(async () => {
      const bytes = await this.storage.read(storageKey);
      return createDerivative(bytes, mime, options, this.config);
    });
    this.pending.set(key, operation);
    try {
      const created = await operation;
      this.remember(key, created);
      return created;
    } finally {
      if (this.pending.get(key) === operation) this.pending.delete(key);
    }
  }

  private remember(key: string, value: MediaDerivative): void {
    if (value.size > this.cacheByteLimit) return;
    this.cache.set(key, { value });
    this.cachedBytes += value.size;
    while (this.cache.size > this.cacheEntries || this.cachedBytes > this.cacheByteLimit) {
      const oldest = this.cache.keys().next();
      if (oldest.done) break;
      const entry = this.cache.get(oldest.value);
      this.cache.delete(oldest.value);
      if (entry) this.cachedBytes -= entry.value.size;
    }
  }
}
