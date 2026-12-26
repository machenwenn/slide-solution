import { createHash, randomUUID } from "node:crypto";
import { DecodeLimiter, processImage, type ProcessedImage } from "./image-pipeline";
import type { ClaimMediaImport, MediaImportOperation, MediaImportStore } from "./import-types";
import { MediaServiceError, type MediaDescriptor } from "./lifecycle";
import type { MediaStorage } from "./storage";

export interface MediaImportServiceConfig {
  readonly maxInputBytes: number;
  readonly maxInputPixels: number;
  readonly maxAnimationFrames: number;
  readonly maxOutputLongSide: number;
  readonly maxDecodeConcurrency: number;
  readonly maxOwnerBytes: number;
  readonly importWaitMs: number;
  readonly importPollMs: number;
  readonly importStaleMs: number;
}

export interface MediaImportInput {
  readonly ownerId: string;
  readonly deckId: string;
  readonly operationKey: string;
  readonly data: Uint8Array;
}

interface MediaImportDependencies {
  readonly decode?: (data: Uint8Array) => Promise<ProcessedImage>;
  readonly createAssetId?: () => string;
  readonly now?: () => number;
  readonly sleep?: (milliseconds: number) => Promise<void>;
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class MediaImportService {
  private readonly decode: (data: Uint8Array) => Promise<ProcessedImage>;
  private readonly createAssetId: () => string;
  private readonly now: () => number;
  private readonly sleep: (milliseconds: number) => Promise<void>;

  constructor(
    private readonly store: MediaImportStore,
    private readonly storage: MediaStorage,
    private readonly config: MediaImportServiceConfig,
    dependencies: MediaImportDependencies = {},
  ) {
    const limiter = new DecodeLimiter(config.maxDecodeConcurrency);
    this.decode = dependencies.decode ?? ((data) => processImage(data, config, limiter));
    this.createAssetId = dependencies.createAssetId ?? randomUUID;
    this.now = dependencies.now ?? Date.now;
    this.sleep = dependencies.sleep ?? defaultSleep;
  }

  async importMedia(input: MediaImportInput): Promise<MediaDescriptor> {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(input.operationKey)) {
      throw new MediaServiceError("MEDIA_INVALID_INPUT", "Invalid media operation key");
    }
    if (input.data.byteLength === 0) {
      throw new MediaServiceError("MEDIA_INVALID_INPUT", "The uploaded file is empty");
    }
    if (input.data.byteLength > this.config.maxInputBytes) {
      throw new MediaServiceError("MEDIA_TOO_LARGE", "The uploaded file exceeds the size limit");
    }
    await this.store.assertDeckOwnership(input.ownerId, input.deckId);
    await this.store.reconcileStaleOperations(
      input.ownerId,
      this.now() - this.config.importStaleMs,
    );
    const usage = await this.store.getStorageUsage(input.ownerId);
    if (usage + input.data.byteLength > this.config.maxOwnerBytes) {
      throw new MediaServiceError("MEDIA_QUOTA_EXCEEDED", "Media storage quota exceeded");
    }
    const payloadHash = createHash("sha256")
      .update(input.deckId)
      .update("\0")
      .update(input.data)
      .digest("hex");
    let waitStarted: number | null = null;

    for (;;) {
      const existing = await this.store.getOperation(input.ownerId, input.operationKey);
      if (existing) this.assertSamePayload(existing, input.deckId, payloadHash);
      if (existing?.state === "ready") {
        if (!existing.assetId) {
          throw new MediaServiceError("MEDIA_IMPORT_FAILED", "Completed import has no media id");
        }
        return this.store.getDescriptor(input.ownerId, existing.assetId);
      }

      const stale =
        existing?.state === "processing" &&
        this.now() - existing.updatedAt.getTime() >= this.config.importStaleMs;
      if (existing?.state === "processing" && !stale) {
        waitStarted ??= this.now();
        if (this.now() - waitStarted >= this.config.importWaitMs) {
          throw new MediaServiceError("MEDIA_IMPORT_IN_PROGRESS", "Media import is already running");
        }
        await this.sleep(this.config.importPollMs);
        continue;
      }

      const candidate: ClaimMediaImport = {
        ownerId: input.ownerId,
        key: input.operationKey,
        deckId: input.deckId,
        payloadHash,
        assetId: this.createAssetId(),
        storageKey: this.storage.createKey(),
      };
      const expectedUpdatedAt =
        existing && (existing.state === "failed" || stale)
          ? existing.updatedAt.getTime()
          : undefined;
      const claim = await this.store.claimOperation(candidate, expectedUpdatedAt);
      if (claim === "conflict") {
        throw new MediaServiceError(
          "MEDIA_OPERATION_CONFLICT",
          "The operation key was already used for different content",
        );
      }
      if (claim === "exists") {
        waitStarted ??= this.now();
        await this.sleep(this.config.importPollMs);
        continue;
      }
      return await this.executeClaim(candidate, input.data);
    }
  }

  private assertSamePayload(
    operation: MediaImportOperation,
    deckId: string,
    payloadHash: string,
  ): void {
    if (operation.deckId !== deckId || operation.payloadHash !== payloadHash) {
      throw new MediaServiceError(
        "MEDIA_OPERATION_CONFLICT",
        "The operation key was already used for different content",
      );
    }
  }

  private async executeClaim(
    candidate: ClaimMediaImport,
    data: Uint8Array,
  ): Promise<MediaDescriptor> {
    try {
      const image = await this.decode(data);
      const reservation = await this.store.reserveOperation({
        ...candidate,
        reservedBytes: image.size,
        maxOwnerBytes: this.config.maxOwnerBytes,
      });
      if (reservation === "superseded") {
        const current = await this.store.getOperation(candidate.ownerId, candidate.key);
        if (current?.state === "ready" && current.assetId) {
          return await this.store.getDescriptor(candidate.ownerId, current.assetId);
        }
        throw new MediaServiceError("MEDIA_IMPORT_IN_PROGRESS", "Media import was superseded");
      }
      await this.storage.writeAtomic(candidate.storageKey, image.data);
      const result = await this.store.completeOperation({
        ...candidate,
        image,
        maxOwnerBytes: this.config.maxOwnerBytes,
      });
      if (result === "superseded") {
        await this.storage.remove(candidate.storageKey).catch(() => undefined);
        const current = await this.store.getOperation(candidate.ownerId, candidate.key);
        if (current?.state === "ready" && current.assetId) {
          return await this.store.getDescriptor(candidate.ownerId, current.assetId);
        }
        throw new MediaServiceError("MEDIA_IMPORT_IN_PROGRESS", "Media import was superseded");
      }
      return {
        assetId: candidate.assetId,
        width: image.width,
        height: image.height,
        mime: image.mime,
      };
    } catch (error) {
      await this.storage.remove(candidate.storageKey).catch(() => undefined);
      const errorCode = error instanceof MediaServiceError ? error.code : "MEDIA_IMPORT_FAILED";
      await this.store
        .failOperation(candidate.ownerId, candidate.key, candidate.assetId, errorCode)
        .catch(() => undefined);
      if (error instanceof MediaServiceError) throw error;
      throw new MediaServiceError("MEDIA_IMPORT_FAILED", "Media import failed");
    }
  }
}
