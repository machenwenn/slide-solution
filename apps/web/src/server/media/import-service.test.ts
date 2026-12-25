import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MediaImportService, type MediaImportServiceConfig } from "./import-service";
import type {
  ClaimMediaImport,
  ClaimMediaImportResult,
  CompleteMediaImport,
  CompleteMediaImportResult,
  MediaImportOperation,
  MediaImportStore,
  ReserveMediaImport,
  ReserveMediaImportResult,
} from "./import-types";
import { DecodeLimiter, processImage, type ProcessedImage } from "./image-pipeline";
import { MediaServiceError, type MediaDescriptor } from "./lifecycle";
import { MediaStorage } from "./storage";
import { animatedGif } from "./testing/gif-fixtures";

const config: MediaImportServiceConfig = {
  maxInputBytes: 1024,
  maxInputPixels: 1000,
  maxAnimationFrames: 200,
  maxOutputLongSide: 256,
  maxDecodeConcurrency: 2,
  maxOwnerBytes: 10_000,
  importWaitMs: 100,
  importPollMs: 1,
  importStaleMs: 1000,
};

const image: ProcessedImage = {
  data: Buffer.from("normalized"),
  width: 640,
  height: 480,
  mime: "image/png",
  size: 10,
};

class MemoryImportStore implements MediaImportStore {
  readonly operations = new Map<string, MediaImportOperation>();
  readonly media = new Map<string, MediaDescriptor>();
  readonly decks = new Set<string>();
  usage = 0;

  constructor(private readonly now: () => number = Date.now) {}

  private id(ownerId: string, key: string): string {
    return `${ownerId}:${key}`;
  }

  async assertDeckOwnership(ownerId: string, deckId: string): Promise<void> {
    await Promise.resolve();
    if (!this.decks.has(this.id(ownerId, deckId))) {
      throw new MediaServiceError("MEDIA_NOT_FOUND", "Deck not found");
    }
  }

  async getStorageUsage(): Promise<number> {
    await Promise.resolve();
    return this.usage + [...this.operations.values()]
      .filter((operation) => operation.state === "processing")
      .reduce((total, operation) => total + operation.reservedBytes, 0);
  }

  async reconcileStaleOperations(ownerId: string, staleBefore: number): Promise<void> {
    await Promise.resolve();
    for (const [id, operation] of this.operations) {
      if (
        operation.ownerId === ownerId &&
        operation.state === "processing" &&
        operation.updatedAt.getTime() < staleBefore
      ) {
        this.operations.set(id, {
          ...operation,
          state: "failed",
          errorCode: "MEDIA_IMPORT_FAILED",
          reservedBytes: 0,
        });
      }
    }
  }

  async getOperation(ownerId: string, key: string): Promise<MediaImportOperation | null> {
    await Promise.resolve();
    return this.operations.get(this.id(ownerId, key)) ?? null;
  }

  async claimOperation(
    candidate: ClaimMediaImport,
    expectedUpdatedAt?: number,
  ): Promise<ClaimMediaImportResult> {
    await Promise.resolve();
    const id = this.id(candidate.ownerId, candidate.key);
    const existing = this.operations.get(id);
    if (!existing) {
      const date = new Date(this.now());
      this.operations.set(id, {
        ...candidate,
        state: "processing",
        reservedBytes: 0,
        errorCode: null,
        createdAt: date,
        updatedAt: date,
      });
      return "claimed";
    }
    if (existing.deckId !== candidate.deckId || existing.payloadHash !== candidate.payloadHash) {
      return "conflict";
    }
    if (existing.state === "ready" || expectedUpdatedAt === undefined) return "exists";
    if (existing.updatedAt.getTime() !== expectedUpdatedAt) return "exists";
    this.operations.set(id, {
      ...candidate,
      state: "processing",
      reservedBytes: 0,
      errorCode: null,
      createdAt: existing.createdAt,
      updatedAt: new Date(this.now()),
    });
    return "claimed";
  }

  reserveOperation(input: ReserveMediaImport): Promise<ReserveMediaImportResult> {
    const id = this.id(input.ownerId, input.key);
    const existing = this.operations.get(id);
    if (!existing || existing.state !== "processing" || existing.assetId !== input.assetId) {
      return Promise.resolve("superseded");
    }
    const otherReservations = [...this.operations.values()]
      .filter((operation) => operation.state === "processing" && operation.key !== input.key)
      .reduce((total, operation) => total + operation.reservedBytes, 0);
    if (this.usage + otherReservations + input.reservedBytes > input.maxOwnerBytes) {
      return Promise.reject(
        new MediaServiceError("MEDIA_QUOTA_EXCEEDED", "Media storage quota exceeded"),
      );
    }
    this.operations.set(id, {
      ...existing,
      reservedBytes: input.reservedBytes,
      updatedAt: new Date(this.now()),
    });
    return Promise.resolve("reserved");
  }

  async completeOperation(input: CompleteMediaImport): Promise<CompleteMediaImportResult> {
    await Promise.resolve();
    const id = this.id(input.ownerId, input.key);
    const existing = this.operations.get(id);
    if (
      !existing ||
      existing.state !== "processing" ||
      existing.assetId !== input.assetId ||
      existing.reservedBytes !== input.image.size
    ) {
      return "superseded";
    }
    const otherReservations = [...this.operations.values()]
      .filter((operation) => operation.state === "processing" && operation.key !== input.key)
      .reduce((total, operation) => total + operation.reservedBytes, 0);
    if (this.usage + otherReservations + input.image.size > input.maxOwnerBytes) {
      throw new MediaServiceError("MEDIA_QUOTA_EXCEEDED", "Media storage quota exceeded");
    }
    this.usage += input.image.size;
    this.media.set(input.assetId, {
      assetId: input.assetId,
      width: input.image.width,
      height: input.image.height,
      mime: input.image.mime,
    });
    this.operations.set(id, {
      ...existing,
      state: "ready",
      reservedBytes: 0,
      errorCode: null,
      updatedAt: new Date(this.now()),
    });
    return "completed";
  }

  async failOperation(
    ownerId: string,
    key: string,
    assetId: string,
    errorCode: string,
  ): Promise<void> {
    await Promise.resolve();
    const id = this.id(ownerId, key);
    const existing = this.operations.get(id);
    if (existing?.state === "processing" && existing.assetId === assetId) {
      this.operations.set(id, {
        ...existing,
        state: "failed",
        reservedBytes: 0,
        errorCode,
        updatedAt: new Date(this.now()),
      });
    }
  }

  async getDescriptor(_ownerId: string, assetId: string): Promise<MediaDescriptor> {
    await Promise.resolve();
    const descriptor = this.media.get(assetId);
    if (!descriptor) throw new MediaServiceError("MEDIA_NOT_FOUND", "Media not found");
    return descriptor;
  }
}

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function fixture(
  decode: (data: Uint8Array) => Promise<ProcessedImage>,
  dependencies: { now?: () => number; sleep?: (milliseconds: number) => Promise<void> } = {},
  overrides: Partial<MediaImportServiceConfig> = {},
) {
  const directory = await mkdtemp(join(tmpdir(), "slide-import-"));
  directories.push(directory);
  const store = new MemoryImportStore(dependencies.now);
  store.decks.add("owner:deck");
  const storage = new MediaStorage(directory);
  let asset = 0;
  const service = new MediaImportService(store, storage, { ...config, ...overrides }, {
    decode,
    createAssetId: () => `asset-${++asset}`,
    ...dependencies,
  });
  return { service, store, storage };
}

const input = { ownerId: "owner", deckId: "deck", operationKey: "operation-1", data: Buffer.from("image") };

describe("MediaImportService", () => {
  it("returns the same descriptor and file for an identical retry", async () => {
    let decodes = 0;
    const { service, store, storage } = await fixture(async () => {
      await Promise.resolve();
      decodes += 1;
      return image;
    });
    const first = await service.importMedia(input);
    const second = await service.importMedia(input);
    expect(second).toEqual(first);
    expect(decodes).toBe(1);
    expect(await storage.inventory()).toHaveLength(1);
    expect(store.operations.get("owner:operation-1")?.state).toBe("ready");
  });

  it("rejects different content with the same operation key", async () => {
    const { service } = await fixture(() => Promise.resolve(image));
    await service.importMedia(input);
    await expect(
      service.importMedia({ ...input, data: Buffer.from("different") }),
    ).rejects.toMatchObject({ code: "MEDIA_OPERATION_CONFLICT" });
  });

  it("serializes concurrent identical retries behind one decode", async () => {
    let release: () => void = () => undefined;
    let notifyStarted: () => void = () => undefined;
    let notifyPolling: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { notifyStarted = resolve; });
    const polling = new Promise<void>((resolve) => { notifyPolling = resolve; });
    let decodes = 0;
    const { service } = await fixture(async () => {
      decodes += 1;
      notifyStarted();
      await gate;
      return image;
    }, {
      now: () => 0,
      sleep: async (milliseconds) => {
        notifyPolling();
        await new Promise((resolve) => setTimeout(resolve, milliseconds));
      },
    });
    const first = service.importMedia(input);
    await started;
    const second = service.importMedia(input);
    await polling;
    release();
    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(secondResult).toEqual(firstResult);
    expect(decodes).toBe(1);
  });

  it("cleans up a failure and allows a same-payload retry", async () => {
    let decodes = 0;
    const { service, storage } = await fixture(async () => {
      await Promise.resolve();
      decodes += 1;
      if (decodes === 1) throw new Error("decode failed");
      return image;
    });
    await expect(service.importMedia(input)).rejects.toMatchObject({ code: "MEDIA_IMPORT_FAILED" });
    expect(await storage.inventory()).toEqual([]);
    const retry = await service.importMedia(input);
    expect(retry.assetId).toBe("asset-2");
    expect(decodes).toBe(2);
  });

  it("checks deck ownership and quota before decoding", async () => {
    let decodes = 0;
    const { service, store } = await fixture(async () => {
      await Promise.resolve();
      decodes += 1;
      return image;
    });
    await expect(
      service.importMedia({ ...input, deckId: "foreign" }),
    ).rejects.toMatchObject({ code: "MEDIA_NOT_FOUND" });
    store.usage = config.maxOwnerBytes;
    await expect(service.importMedia(input)).rejects.toMatchObject({ code: "MEDIA_QUOTA_EXCEEDED" });
    expect(decodes).toBe(0);
  });

  it("rechecks the quota with the normalized bytes before storing them", async () => {
    const data = Buffer.alloc(config.maxOwnerBytes + 1);
    const { service, store, storage } = await fixture(() => Promise.resolve({
      ...image,
      data,
      size: data.byteLength,
    }));
    await expect(service.importMedia(input)).rejects.toMatchObject({
      code: "MEDIA_QUOTA_EXCEEDED",
    });
    expect(store.operations.get("owner:operation-1")?.state).toBe("failed");
    expect(store.media.size).toBe(0);
    expect(await storage.inventory()).toEqual([]);
  });

  it("allows only one of two concurrent normalized reservations within the quota", async () => {
    let decodes = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { service, store } = await fixture(async () => {
      decodes += 1;
      await gate;
      return image;
    }, {}, { maxOwnerBytes: image.size });
    const first = service.importMedia({ ...input, operationKey: "operation-1" });
    const second = service.importMedia({
      ...input,
      operationKey: "operation-2",
      data: Buffer.from("other"),
    });
    await vi.waitFor(() => expect(decodes).toBe(2));
    release();

    const results = await Promise.allSettled([first, second]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: { code: "MEDIA_QUOTA_EXCEEDED" },
    });
    expect(store.usage).toBe(image.size);
    expect([...store.operations.values()]
      .reduce((total, operation) => total + operation.reservedBytes, 0)).toBe(0);
  });

  it("releases an interrupted reservation before recalculating usage", async () => {
    const { service, store } = await fixture(() => Promise.resolve(image), {
      now: () => 10_000,
    });
    store.operations.set("owner:stale", {
      ownerId: "owner",
      key: "stale",
      deckId: "deck",
      payloadHash: "stale-hash",
      assetId: "stale-asset",
      storageKey: "stale-key",
      reservedBytes: config.maxOwnerBytes,
      state: "processing",
      errorCode: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
    });

    await expect(service.importMedia({ ...input, operationKey: "fresh" })).resolves.toMatchObject({
      assetId: "asset-1",
    });
    expect(store.operations.get("owner:stale")).toMatchObject({
      state: "failed",
      reservedBytes: 0,
    });
  });

  it("stores animated GIF bytes with frame-based metadata", async () => {
    const { service, store, storage } = await fixture((data) => processImage(
      data,
      { ...config, maxInputPixels: 24_000_000 },
      new DecodeLimiter(1),
    ));
    const descriptor = await service.importMedia({ ...input, data: await animatedGif() });
    expect(descriptor).toMatchObject({ width: 64, height: 32, mime: "image/gif" });
    const operation = store.operations.get("owner:operation-1");
    if (!operation?.storageKey) throw new Error("Missing stored GIF key");
    const stored = await storage.read(operation.storageKey);
    const metadata = await sharp(stored, { animated: true, pages: -1 }).metadata();
    expect(metadata).toMatchObject({
      format: "gif",
      width: 64,
      height: 96,
      pageHeight: 32,
      pages: 3,
      delay: [40, 80, 120],
      loop: 0,
    });
    expect(store.media.get(descriptor.assetId)).toEqual(descriptor);
  });
});
