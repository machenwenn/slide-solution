import type { MediaDescriptor } from "./lifecycle";
import type { ProcessedImage } from "./image-pipeline";

export type MediaImportState = "processing" | "ready" | "failed";

export interface MediaImportOperation {
  readonly ownerId: string;
  readonly key: string;
  readonly deckId: string;
  readonly payloadHash: string;
  readonly assetId: string | null;
  readonly storageKey: string | null;
  readonly reservedBytes: number;
  readonly state: MediaImportState;
  readonly errorCode: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ClaimMediaImport {
  readonly ownerId: string;
  readonly key: string;
  readonly deckId: string;
  readonly payloadHash: string;
  readonly assetId: string;
  readonly storageKey: string;
}

export interface ReserveMediaImport extends ClaimMediaImport {
  readonly reservedBytes: number;
  readonly maxOwnerBytes: number;
}

export interface CompleteMediaImport extends ClaimMediaImport {
  readonly image: ProcessedImage;
  readonly maxOwnerBytes: number;
}

export type ClaimMediaImportResult = "claimed" | "exists" | "conflict";
export type ReserveMediaImportResult = "reserved" | "superseded";
export type CompleteMediaImportResult = "completed" | "superseded";

export interface MediaImportStore {
  assertDeckOwnership(ownerId: string, deckId: string): Promise<void>;
  getStorageUsage(ownerId: string): Promise<number>;
  reconcileStaleOperations(ownerId: string, staleBefore: number): Promise<void>;
  getOperation(ownerId: string, key: string): Promise<MediaImportOperation | null>;
  claimOperation(
    candidate: ClaimMediaImport,
    expectedUpdatedAt?: number,
  ): Promise<ClaimMediaImportResult>;
  reserveOperation(input: ReserveMediaImport): Promise<ReserveMediaImportResult>;
  completeOperation(input: CompleteMediaImport): Promise<CompleteMediaImportResult>;
  failOperation(ownerId: string, key: string, assetId: string, errorCode: string): Promise<void>;
  getDescriptor(ownerId: string, assetId: string): Promise<MediaDescriptor>;
}
