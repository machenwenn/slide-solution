import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { listContentMigrationInventory } from "../apps/web/src/server/content-migration-inventory.ts";
import { applyContentMigration } from "../apps/web/src/server/content-migration-writer.ts";
import {
  captureContentMigrationSnapshot,
  verifyContentMigration,
} from "../apps/web/src/server/content-migration-verification.ts";
import { mediaV1, titleV1 } from "./content-migration-fixtures.mjs";

if (process.env.CONTENT_MIGRATION_DISPOSABLE !== "true") {
  throw new Error("Content migration concurrency smoke requires an explicitly disposable database");
}

const prisma = new PrismaClient();
const firstWriter = new PrismaClient();
const secondWriter = new PrismaClient();
const clients = [prisma, firstWriter, secondWriter];
let ownerId = null;
let applyOptions = null;

function settle(promise) {
  return promise.then(
    (value) => ({ status: "fulfilled", value }),
    (reason) => ({ status: "rejected", reason }),
  );
}

function fulfilled(outcome) {
  assert.equal(
    outcome.status,
    "fulfilled",
    outcome.reason instanceof Error ? outcome.reason.stack : String(outcome.reason),
  );
  return outcome.value;
}

async function waitForLockWaiters(expected) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const rows = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS count
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND wait_event_type = 'Lock'
        AND query LIKE '%FOR UPDATE OF s%'
    `;
    if (rows[0]?.count >= expected) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Expected ${expected} migration lock waiters`);
}

async function lockSlide(slideId, action) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Slide" WHERE id = ${slideId} FOR UPDATE`;
    await action(tx);
  }, { timeout: 30_000 });
}

async function createDeck(owner, title) {
  return prisma.deck.create({ data: { title, ownerId: owner.id } });
}

async function createMedia(owner, deck) {
  return prisma.media.create({
    data: {
      id: randomUUID(),
      path: "synthetic-not-read",
      storageKey: "synthetic-not-read",
      mime: "image/png",
      size: 1,
      width: 1,
      height: 1,
      state: "ready",
      ownerId: owner.id,
      ownerDeckId: deck.id,
    },
  });
}

async function createSlide(deck, position, data, options = {}) {
  return prisma.slide.create({
    data: {
      deckId: deck.id,
      position,
      type: "content",
      data,
      timerSeconds: options.timerSeconds ?? null,
      imageId: options.imageId ?? null,
      speakerNotes: options.speakerNotes ?? "Synthetic migration note",
      version: options.version ?? 1,
    },
  });
}

async function dropRollbackTrigger() {
  await prisma.$executeRawUnsafe(
    'DROP TRIGGER IF EXISTS "fail_content_migration_relation" ON "SlideMediaReference"',
  );
  await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS "fail_content_migration_relation"()');
}

async function proveTransactionRollback(owner) {
  const deck = await createDeck(owner, "Synthetic rollback deck");
  const media = await createMedia(owner, deck);
  const slide = await createSlide(deck, 0, mediaV1(`rollback-${randomUUID()}`, media.id), {
    timerSeconds: 60,
    imageId: media.id,
    version: 6,
  });
  const before = await captureContentMigrationSnapshot(prisma, owner.id);
  await prisma.$executeRawUnsafe(`
    CREATE FUNCTION "fail_content_migration_relation"() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'synthetic content migration rollback';
    END;
    $$
  `);
  await prisma.$executeRawUnsafe(`
    CREATE TRIGGER "fail_content_migration_relation"
    BEFORE INSERT ON "SlideMediaReference"
    FOR EACH ROW EXECUTE FUNCTION "fail_content_migration_relation"()
  `);
  try {
    const failed = await settle(applyContentMigration(firstWriter, {
      ...applyOptions,
      batchSize: 100,
      maxBatches: 5,
    }));
    assert.equal(failed.status, "rejected");
    assert.deepEqual(
      await prisma.slide.findUniqueOrThrow({ where: { id: slide.id } }),
      slide,
    );
    assert.equal(await prisma.slideMediaReference.count({ where: { slideId: slide.id } }), 0);
  } finally {
    await dropRollbackTrigger();
  }

  const report = fulfilled(await settle(applyContentMigration(firstWriter, {
    ...applyOptions,
    batchSize: 100,
    maxBatches: 5,
  })));
  assert.equal(report.status, "completed");
  assert.equal(report.migratedDocuments, 1);
  const after = await captureContentMigrationSnapshot(prisma, owner.id);
  const verification = verifyContentMigration(before, after);
  assert.equal(verification.decision, "GO", JSON.stringify(verification));
  assert.deepEqual(verification.counts.documents, {
    migrated: 1,
    current: 0,
    preserved: 0,
    nonContent: 0,
  });
}

async function proveConcurrentEdit(owner) {
  const deck = await createDeck(owner, "Synthetic concurrent-edit deck");
  const slide = await createSlide(deck, 0, titleV1(`concurrent-${randomUUID()}`), {
    timerSeconds: 45,
    speakerNotes: "Before concurrent edit",
    version: 2,
  });
  let pending;
  await lockSlide(slide.id, async (tx) => {
    pending = settle(applyContentMigration(firstWriter, {
      ...applyOptions,
      batchSize: 100,
      maxBatches: 5,
    }));
    await waitForLockWaiters(1);
    await tx.slide.update({
      where: { id: slide.id },
      data: {
        speakerNotes: "Committed concurrent edit",
        version: { increment: 1 },
      },
    });
  });
  const report = fulfilled(await pending);
  assert.equal(report.status, "completed");
  assert.equal(report.migratedDocuments, 1);
  const stored = await prisma.slide.findUniqueOrThrow({ where: { id: slide.id } });
  assert.equal(stored.version, slide.version + 2);
  assert.equal(stored.speakerNotes, "Committed concurrent edit");
  assert.equal(stored.timerSeconds, null);
  assert.equal(stored.imageId, null);
  assert.equal(stored.data.graphic.schemaVersion, 2);
}

async function proveDoubleApply(owner) {
  const deck = await createDeck(owner, "Synthetic double-apply deck");
  const media = await createMedia(owner, deck);
  const plain = await createSlide(deck, 0, titleV1(`double-plain-${randomUUID()}`), {
    version: 4,
  });
  const withMedia = await createSlide(
    deck,
    1,
    mediaV1(`double-media-${randomUUID()}`, media.id),
    { imageId: media.id, timerSeconds: 50, version: 5 },
  );
  const before = await captureContentMigrationSnapshot(prisma, owner.id);
  const pending = [];
  await lockSlide(plain.id, async () => {
    for (const writer of [firstWriter, secondWriter]) {
      pending.push(settle(applyContentMigration(writer, {
        ...applyOptions,
        batchSize: 100,
        maxBatches: 5,
      })));
    }
    await waitForLockWaiters(2);
  });
  const reports = await Promise.all(pending);
  const fulfilledReports = reports.map(fulfilled);
  for (const report of fulfilledReports) assert.equal(report.status, "completed");
  assert.equal(
    fulfilledReports.reduce((total, report) => total + report.migratedDocuments, 0),
    2,
  );

  const storedPlain = await prisma.slide.findUniqueOrThrow({ where: { id: plain.id } });
  const storedMedia = await prisma.slide.findUniqueOrThrow({ where: { id: withMedia.id } });
  assert.equal(storedPlain.version, plain.version + 1);
  assert.equal(storedMedia.version, withMedia.version + 1);
  assert.equal(await prisma.slideMediaReference.count({ where: { slideId: plain.id } }), 0);
  assert.equal(await prisma.slideMediaReference.count({ where: { slideId: withMedia.id } }), 1);
  const after = await captureContentMigrationSnapshot(prisma, owner.id);
  const verification = verifyContentMigration(before, after);
  assert.equal(verification.decision, "GO", JSON.stringify(verification));
  assert.deepEqual(verification.counts.documents, {
    migrated: 2,
    current: 2,
    preserved: 0,
    nonContent: 0,
  });
  const inventory = await listContentMigrationInventory(prisma);
  assert.equal(inventory.decision, "GO");
  assert.equal(inventory.counts.convertibleDocuments, 0);
  assert.equal(inventory.counts.currentDocuments, 4);
}

async function main() {
  const databaseRows = await prisma.$queryRaw`SELECT current_database() AS name`;
  const databaseName = databaseRows[0]?.name;
  assert.equal(typeof databaseName, "string");
  assert.equal(process.env.CONTENT_MIGRATION_DATABASE_CONFIRMATION, databaseName);
  applyOptions = {
    backupId: "ci-synthetic-backup",
    databaseConfirmation: databaseName,
  };
  const owner = await prisma.user.create({
    data: {
      email: `content-migration-concurrency-${randomUUID()}@example.test`,
      passwordHash: "synthetic-only",
      authVersion: 0,
    },
  });
  ownerId = owner.id;
  await proveTransactionRollback(owner);
  await proveConcurrentEdit(owner);
  await proveDoubleApply(owner);
  console.log("Content migration concurrency smoke passed: rollback, concurrent edit, and double apply verified");
}

try {
  await main();
} finally {
  await dropRollbackTrigger();
  if (ownerId) {
    await prisma.deck.deleteMany({ where: { ownerId } });
    await prisma.media.deleteMany({ where: { ownerId } });
    await prisma.user.deleteMany({ where: { id: ownerId } });
  }
  await Promise.all(clients.map((client) => client.$disconnect()));
}
