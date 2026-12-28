import { Prisma, type PrismaClient } from "@prisma/client";
import {
  contentMediaConcordanceError,
  parseSlideData,
  readContentSlide,
  type ContentSlideData,
} from "@slide-solution/shared";
import {
  listContentMigrationInventory,
  type ContentMigrationInventoryReport,
} from "./content-migration-inventory";
import {
  readSlideMediaReferences,
  sameSlideMediaReferences,
  slideMediaReferences,
  syncSlideMediaReferences,
} from "./graphic-media";
import {
  getOwnedMediaDescriptors,
  MediaServiceError,
} from "./media/lifecycle";

export interface ContentMigrationApplyOptions {
  readonly backupId: string;
  readonly databaseConfirmation: string;
  readonly batchSize?: number;
  readonly maxBatches?: number;
  readonly cursor?: string | null;
}

export interface ContentMigrationDeferred {
  readonly slideId: string;
  readonly reason: string;
}

export interface ContentMigrationWriterReport {
  readonly mode: "apply";
  readonly status: "blocked" | "in-progress" | "deferred" | "completed";
  readonly inventory: ContentMigrationInventoryReport;
  readonly batches: number;
  readonly scannedDocuments: number;
  readonly migratedDocuments: number;
  readonly currentDocuments: number;
  readonly deferred: readonly ContentMigrationDeferred[];
  readonly nextCursor: string | null;
  readonly retryRequired: boolean;
  readonly retryCursor: string | null;
}

interface MigrationBatchRow {
  readonly id: string;
  readonly deckId: string;
  readonly ownerId: string;
  readonly data: unknown;
  readonly imageId: string | null;
  readonly timerSeconds: number | null;
  readonly speakerNotes: string | null;
  readonly position: number;
  readonly version: number;
}

interface BatchDeferred extends ContentMigrationDeferred {
  readonly predecessor: string | null;
}

interface BatchOutcome {
  readonly scanned: number;
  readonly migrated: number;
  readonly current: number;
  readonly deferred: readonly BatchDeferred[];
  readonly nextCursor: string | null;
}

interface NormalizedApplyOptions {
  readonly backupId: string;
  readonly databaseConfirmation: string;
  readonly batchSize: number;
  readonly maxBatches: number;
  readonly cursor: string | null;
}

const maxTransactionAttempts = 3;
const retryableTransactionCodes = new Set(["P2034", "40001", "40P01"]);

function nestedErrorCode(value: unknown, path: readonly string[]): string | null {
  let current = value;
  for (const key of path) {
    if (typeof current !== "object" || current === null || !(key in current)) return null;
    current = Reflect.get(current, key);
  }
  return typeof current === "string" ? current : null;
}

function transactionErrorCodes(error: unknown): string[] {
  return [
    nestedErrorCode(error, ["code"]),
    nestedErrorCode(error, ["cause", "code"]),
    nestedErrorCode(error, ["cause", "originalCode"]),
    nestedErrorCode(error, ["meta", "code"]),
    nestedErrorCode(error, ["meta", "driverAdapterError", "originalCode"]),
    nestedErrorCode(error, ["meta", "driverAdapterError", "cause", "originalCode"]),
  ].filter((code): code is string => code !== null);
}

export async function runContentMigrationTransaction<T>(
  operation: () => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const retryable = transactionErrorCodes(error)
        .some((code) => retryableTransactionCodes.has(code));
      if (attempt >= maxTransactionAttempts || !retryable) throw error;
    }
  }
}

function normalizeOptions(options: ContentMigrationApplyOptions): NormalizedApplyOptions {
  const backupId = options.backupId.trim();
  const databaseConfirmation = options.databaseConfirmation.trim();
  const batchSize = options.batchSize ?? 25;
  const maxBatches = options.maxBatches ?? 100;
  const cursor = options.cursor ?? null;
  if (backupId.length === 0 || backupId.length > 200 ||
    databaseConfirmation.length === 0 || databaseConfirmation.length > 200) {
    throw new Error("Content migration safety attestations are invalid; no writes were performed.");
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100 ||
    !Number.isInteger(maxBatches) || maxBatches < 1 || maxBatches > 1000) {
    throw new Error("Content migration batch bounds are invalid; no writes were performed.");
  }
  if (cursor !== null && (cursor.length === 0 || cursor.length > 200)) {
    throw new Error("Content migration cursor is invalid; no writes were performed.");
  }
  return { backupId, databaseConfirmation, batchSize, maxBatches, cursor };
}

async function confirmDatabase(
  prisma: PrismaClient,
  expected: string,
): Promise<void> {
  const rows = await prisma.$queryRaw<{ name: string }[]>`
    SELECT current_database() AS name
  `;
  if (rows[0]?.name !== expected) {
    throw new Error("Content migration database confirmation failed; no writes were performed.");
  }
}

async function readBatch(
  tx: Prisma.TransactionClient,
  cursor: string | null,
  batchSize: number,
): Promise<MigrationBatchRow[]> {
  if (cursor !== null) {
    return tx.$queryRaw<MigrationBatchRow[]>`
      SELECT s.id, s."deckId", d."ownerId", s.data, s."imageId",
        s."timerSeconds", s."speakerNotes", s.position, s.version
      FROM "Slide" s
      JOIN "Deck" d ON d.id = s."deckId"
      WHERE s.type = 'content' AND s.id > ${cursor}
      ORDER BY s.id ASC
      LIMIT ${batchSize}
      FOR UPDATE OF s
    `;
  }
  return tx.$queryRaw<MigrationBatchRow[]>`
    SELECT s.id, s."deckId", d."ownerId", s.data, s."imageId",
      s."timerSeconds", s."speakerNotes", s.position, s.version
    FROM "Slide" s
    JOIN "Deck" d ON d.id = s."deckId"
    WHERE s.type = 'content'
    ORDER BY s.id ASC
    LIMIT ${batchSize}
    FOR UPDATE OF s
  `;
}

async function migrateRow(
  tx: Prisma.TransactionClient,
  row: MigrationBatchRow,
): Promise<"migrated" | "current" | ContentMigrationDeferred> {
  const reading = readContentSlide({
    slideId: row.id,
    data: row.data as ContentSlideData,
    imageId: row.imageId,
  });
  if (reading.status === "review") {
    return { slideId: row.id, reason: `review-${reading.reason}` };
  }
  if (reading.status === "blocked") {
    return { slideId: row.id, reason: `blocked-${reading.reason}` };
  }
  if (reading.source === "v2") return "current";

  const expectedReferences = slideMediaReferences(reading.data);
  const existingReferences = await readSlideMediaReferences(tx, [row.id]);
  if ((existingReferences.get(row.id) ?? []).length > 0) {
    return { slideId: row.id, reason: "unexpected-references" };
  }
  const concordanceError = contentMediaConcordanceError(reading.data, null);
  if (concordanceError) return { slideId: row.id, reason: "media-mismatch" };
  const assetIds = [...new Set([
    ...(row.imageId === null ? [] : [row.imageId]),
    ...expectedReferences.map((reference) => reference.mediaId),
  ])];
  try {
    await getOwnedMediaDescriptors(tx, row.ownerId, assetIds, { lock: "key-share" });
  } catch (error) {
    if (error instanceof MediaServiceError) {
      return { slideId: row.id, reason: "media-unavailable" };
    }
    throw error;
  }

  const updated = await tx.slide.updateMany({
    where: { id: row.id, deckId: row.deckId, type: "content", version: row.version },
    data: {
      data: reading.data,
      imageId: null,
      timerSeconds: null,
      version: { increment: 1 },
    },
  });
  if (updated.count !== 1) return { slideId: row.id, reason: "version-conflict" };
  await syncSlideMediaReferences(tx, row.id, reading.data);
  const storedReferences = await readSlideMediaReferences(tx, [row.id]);
  if (!sameSlideMediaReferences(
    expectedReferences,
    storedReferences.get(row.id) ?? [],
  )) {
    throw new Error("Content migration relation verification failed; the batch was rolled back.");
  }
  const stored = await tx.slide.findFirst({
    where: { id: row.id, version: row.version + 1 },
    select: {
      data: true,
      imageId: true,
      timerSeconds: true,
      speakerNotes: true,
      position: true,
    },
  });
  if (!stored || stored.imageId !== null || stored.timerSeconds !== null ||
    stored.speakerNotes !== row.speakerNotes || stored.position !== row.position) {
    throw new Error("Content migration row verification failed; the batch was rolled back.");
  }
  const storedData = parseSlideData(stored.data);
  if (!sameSlideMediaReferences(
    expectedReferences,
    slideMediaReferences(storedData),
  )) {
    throw new Error("Content migration data verification failed; the batch was rolled back.");
  }
  return "migrated";
}

async function migrateBatch(
  tx: Prisma.TransactionClient,
  cursor: string | null,
  batchSize: number,
): Promise<BatchOutcome> {
  const rows = await readBatch(tx, cursor, batchSize);
  let batchCursor = cursor;
  let migrated = 0;
  let current = 0;
  const deferred: BatchDeferred[] = [];
  for (const row of rows) {
    const predecessor = batchCursor;
    const result = await migrateRow(tx, row);
    if (result === "migrated") migrated += 1;
    else if (result === "current") current += 1;
    else deferred.push({ ...result, predecessor });
    batchCursor = row.id;
  }
  return {
    scanned: rows.length,
    migrated,
    current,
    deferred,
    nextCursor: batchCursor,
  };
}

export async function applyContentMigration(
  prisma: PrismaClient,
  options: ContentMigrationApplyOptions,
): Promise<ContentMigrationWriterReport> {
  const normalized = normalizeOptions(options);
  await confirmDatabase(prisma, normalized.databaseConfirmation);
  const inventory = await listContentMigrationInventory(prisma);
  let scanCursor = normalized.cursor;
  let batches = 0;
  let scannedDocuments = 0;
  let migratedDocuments = 0;
  let currentDocuments = 0;
  let lastBatchSize = 0;
  let retryRequired = false;
  let retryCursor: string | null = null;
  const deferred: ContentMigrationDeferred[] = [];
  const deferredKeys = new Set<string>();

  if (inventory.decision === "GO") {
    while (batches < normalized.maxBatches) {
      const outcome = await runContentMigrationTransaction(() => prisma.$transaction(
        (tx) => migrateBatch(tx, scanCursor, normalized.batchSize),
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ));
      batches += 1;
      scannedDocuments += outcome.scanned;
      migratedDocuments += outcome.migrated;
      currentDocuments += outcome.current;
      lastBatchSize = outcome.scanned;
      for (const issue of outcome.deferred) {
        if (!retryRequired) {
          retryRequired = true;
          retryCursor = issue.predecessor;
        }
        const key = `${issue.slideId}\0${issue.reason}`;
        if (deferredKeys.has(key)) continue;
        deferredKeys.add(key);
        deferred.push({ slideId: issue.slideId, reason: issue.reason });
      }
      scanCursor = outcome.nextCursor;
      if (outcome.scanned < normalized.batchSize) break;
    }
  }

  const status = inventory.decision !== "GO"
    ? "blocked"
    : retryRequired
      ? "deferred"
      : batches >= normalized.maxBatches && lastBatchSize === normalized.batchSize
        ? "in-progress"
        : "completed";
  deferred.sort((left, right) =>
    left.slideId.localeCompare(right.slideId) || left.reason.localeCompare(right.reason));
  return {
    mode: "apply",
    status,
    inventory,
    batches,
    scannedDocuments,
    migratedDocuments,
    currentDocuments,
    deferred,
    nextCursor: scanCursor,
    retryRequired,
    retryCursor,
  };
}
