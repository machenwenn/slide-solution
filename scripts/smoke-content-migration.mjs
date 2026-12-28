import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { listContentMigrationInventory } from "../apps/web/src/server/content-migration-inventory.ts";
import {
  captureContentMigrationSnapshot,
  verifyContentMigration,
} from "../apps/web/src/server/content-migration-verification.ts";
import { mediaV1, mediaV2, titleV1, titleV2 } from "./content-migration-fixtures.mjs";

if (process.env.CONTENT_MIGRATION_DISPOSABLE !== "true") {
  throw new Error("Content migration smoke requires an explicitly disposable database");
}

const root = resolve(import.meta.dirname, "..");
const cli = resolve(root, "scripts/migrate-content.mjs");
const prisma = new PrismaClient();
let ownerId = null;

function runCli(args, expectedStatus) {
  const result = spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, CONTENT_MIGRATION_APPLY_ENABLED: "true" },
  });
  assert.equal(result.status, expectedStatus, result.stderr || result.stdout);
  return result.stdout ? JSON.parse(result.stdout) : null;
}

async function main() {
  const databaseRows = await prisma.$queryRaw`
    SELECT current_database() AS name
  `;
  const databaseName = databaseRows[0]?.name;
  assert.equal(typeof databaseName, "string");
  assert.equal(process.env.CONTENT_MIGRATION_DATABASE_CONFIRMATION, databaseName);
  const applyArgs = [
    "--apply",
    "--backup-id",
    "ci-synthetic-backup",
    "--database-confirmation",
    databaseName,
  ];

  const owner = await prisma.user.create({
    data: {
      email: `content-migration-${randomUUID()}@example.test`,
      passwordHash: "synthetic-only",
      authVersion: 0,
    },
  });
  ownerId = owner.id;
  const deck = await prisma.deck.create({
    data: { title: "Synthetic migration deck", ownerId: owner.id },
  });
  const media = await prisma.media.create({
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
  const plainPrefix = `plain-${randomUUID()}`;
  const mediaPrefix = `media-${randomUUID()}`;
  const currentPrefix = `current-${randomUUID()}`;
  const plain = await prisma.slide.create({
    data: {
      deckId: deck.id,
      position: 0,
      type: "content",
      data: titleV1(plainPrefix),
      timerSeconds: 45,
      speakerNotes: "Preserve plain note",
      version: 2,
    },
  });
  const withMedia = await prisma.slide.create({
    data: {
      deckId: deck.id,
      position: 1,
      type: "content",
      data: mediaV1(mediaPrefix, media.id),
      imageId: media.id,
      timerSeconds: 50,
      speakerNotes: "Preserve media note",
      version: 3,
    },
  });
  const current = await prisma.slide.create({
    data: {
      deckId: deck.id,
      position: 2,
      type: "content",
      data: titleV2(currentPrefix),
      timerSeconds: 30,
      speakerNotes: "Preserve current note",
      version: 7,
    },
  });
  const otherDeck = await prisma.deck.create({
    data: { title: "Synthetic shared-media deck", ownerId: owner.id },
  });
  const sharedPrefix = `shared-${randomUUID()}`;
  const shared = await prisma.slide.create({
    data: {
      deckId: otherDeck.id,
      position: 0,
      type: "content",
      data: mediaV2(sharedPrefix, media.id),
      speakerNotes: "Preserve shared-media note",
      version: 9,
    },
  });
  const sharedImage = Object.values(shared.data.graphic.elements)
    .find((element) => element.role === "image");
  assert.equal(sharedImage?.kind, "image");
  assert.equal(sharedImage.assetId, media.id);
  await prisma.slideMediaReference.create({
    data: { slideId: shared.id, elementId: sharedImage.id, mediaId: media.id },
  });
  const session = await prisma.gameSession.create({
    data: {
      deckId: deck.id,
      hostId: owner.id,
      pin: String(randomInt(100000, 1000000)),
      status: "ended",
      endedAt: new Date(),
    },
  });
  const deckBefore = await prisma.deck.findUniqueOrThrow({ where: { id: deck.id } });
  const slidesBefore = await prisma.slide.findMany({
    where: { deckId: deck.id },
    orderBy: { position: "asc" },
  });
  const frozenBefore = await prisma.sessionSlide.findMany({
    where: { sessionId: session.id },
    orderBy: { position: "asc" },
  });
  assert.equal(frozenBefore.length, 3);

  const refused = spawnSync(process.execPath, [
    "--import",
    "tsx",
    cli,
    "--apply",
    "--backup-id",
    "ci-synthetic-backup",
    "--database-confirmation",
    "wrong-database",
  ], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, CONTENT_MIGRATION_APPLY_ENABLED: "true" },
  });
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, "");
  assert.deepEqual(
    await prisma.slide.findMany({ where: { deckId: deck.id }, orderBy: { position: "asc" } }),
    slidesBefore,
  );

  const blockedDeck = await prisma.deck.create({
    data: { title: "Synthetic blocked deck", ownerId: owner.id },
  });
  const blockedSlide = await prisma.slide.create({
    data: {
      deckId: blockedDeck.id,
      position: 0,
      type: "content",
      data: { type: "content", title: "Classic review", body: "No automatic conversion" },
      speakerNotes: "Preserve blocked note",
      version: 4,
    },
  });
  const blocked = runCli(applyArgs, 2);
  assert.equal(blocked.status, "blocked");
  assert.equal(blocked.migratedDocuments, 0);
  assert.deepEqual(
    await prisma.slide.findUniqueOrThrow({ where: { id: blockedSlide.id } }),
    blockedSlide,
  );
  assert.deepEqual(
    await prisma.slide.findMany({ where: { deckId: deck.id }, orderBy: { position: "asc" } }),
    slidesBefore,
  );
  await prisma.deck.delete({ where: { id: blockedDeck.id } });

  const snapshotBefore = await captureContentMigrationSnapshot(prisma, owner.id);
  assert.equal(snapshotBefore.decks.length, 2);
  assert.equal(snapshotBefore.slides.length, 4);
  assert.equal(snapshotBefore.slideReferences.length, 1);
  let cursor = null;
  let completed = null;
  let migratedDocuments = 0;
  let currentDocuments = 0;
  let attempts = 0;
  for (; attempts < 6; attempts += 1) {
    const args = [...applyArgs, "--batch-size", "1", "--max-batches", "1"];
    if (cursor !== null) args.push("--cursor", cursor);
    const report = runCli(args, 0);
    migratedDocuments += report.migratedDocuments;
    currentDocuments += report.currentDocuments;
    cursor = report.nextCursor;
    if (report.status === "completed") {
      completed = report;
      break;
    }
    assert.equal(report.status, "in-progress");
  }
  assert.equal(completed?.status, "completed");
  assert.equal(migratedDocuments, 2);
  assert.equal(currentDocuments, 2);
  assert.ok(attempts >= 2);

  const versionsAfterMigration = await prisma.slide.findMany({
    where: { deckId: deck.id },
    orderBy: { position: "asc" },
  });
  const snapshotAfterMigration = await captureContentMigrationSnapshot(prisma, owner.id);
  const repeated = runCli([...applyArgs, "--batch-size", "10"], 0);
  assert.equal(repeated.status, "completed");
  assert.equal(repeated.migratedDocuments, 0);
  assert.equal(repeated.currentDocuments, 4);
  assert.deepEqual(
    await prisma.slide.findMany({ where: { deckId: deck.id }, orderBy: { position: "asc" } }),
    versionsAfterMigration,
  );
  const snapshotAfterReplay = await captureContentMigrationSnapshot(prisma, owner.id);
  assert.deepEqual(snapshotAfterReplay, snapshotAfterMigration);

  const slidesAfter = await prisma.slide.findMany({
    where: { deckId: deck.id },
    orderBy: { position: "asc" },
  });
  assert.deepEqual(await prisma.deck.findUniqueOrThrow({ where: { id: deck.id } }), deckBefore);
  for (const before of slidesBefore) {
    const after = slidesAfter.find((slide) => slide.id === before.id);
    assert.ok(after);
    assert.equal(after.position, before.position);
    assert.equal(after.speakerNotes, before.speakerNotes);
    if (before.id === current.id) {
      assert.equal(after.version, before.version);
      assert.equal(after.timerSeconds, before.timerSeconds);
      assert.deepEqual(after.data, before.data);
      assert.equal(after.imageId, before.imageId);
      continue;
    }
    assert.equal(after.version, before.version + 1);
    assert.equal(after.imageId, null);
    assert.equal(after.timerSeconds, null);
    assert.equal(after.data.graphic.schemaVersion, 2);
    assert.deepEqual(
      Object.keys(after.data.graphic.elements).sort(),
      Object.keys(before.data.graphic.elements).sort(),
    );
  }
  assert.deepEqual(
    await prisma.slide.findUniqueOrThrow({ where: { id: shared.id } }),
    shared,
  );
  const relations = await prisma.slideMediaReference.findMany({
    where: { slide: { deck: { ownerId: owner.id } } },
  });
  assert.equal(relations.length, 2);
  assert.deepEqual(
    new Set(relations.map((reference) => JSON.stringify(reference))),
    new Set([
      JSON.stringify({
        slideId: withMedia.id,
        elementId: `${mediaPrefix}-image`,
        mediaId: media.id,
      }),
      JSON.stringify({
        slideId: shared.id,
        elementId: sharedImage.id,
        mediaId: media.id,
      }),
    ]),
  );
  assert.equal(relations.some((reference) => reference.slideId === plain.id), false);

  const frozenAfter = await prisma.sessionSlide.findMany({
    where: { sessionId: session.id },
    orderBy: { position: "asc" },
  });
  assert.deepEqual(frozenAfter, frozenBefore);
  const semanticVerification = verifyContentMigration(snapshotBefore, snapshotAfterReplay);
  assert.equal(semanticVerification.decision, "GO", JSON.stringify(semanticVerification));
  assert.deepEqual(semanticVerification.counts.documents, {
    migrated: 2,
    current: 2,
    preserved: 0,
    nonContent: 0,
  });
  assert.deepEqual(semanticVerification.counts.rows.slideReferences, { before: 1, after: 2 });
  assert.deepEqual(semanticVerification.counts.rows.frozenSlides, { before: 3, after: 3 });
  assert.deepEqual(semanticVerification.counts.mediaQuotaOwners, { before: 1, after: 1 });
  const inventoryAfter = await listContentMigrationInventory(prisma);
  assert.equal(inventoryAfter.decision, "GO");
  assert.equal(inventoryAfter.counts.convertibleDocuments, 0);
  assert.equal(inventoryAfter.counts.currentDocuments, 4);
  assert.equal(inventoryAfter.counts.exceptionDocuments, 0);
  assert.equal(inventoryAfter.counts.conflictDocuments, 0);
  console.log("Content migration smoke passed: bounded resume, idempotence, semantic snapshots, shared media, and frozen snapshots verified");
}

try {
  await main();
} finally {
  if (ownerId) {
    await prisma.gameSession.deleteMany({ where: { hostId: ownerId } });
    await prisma.deck.deleteMany({ where: { ownerId } });
    await prisma.media.deleteMany({ where: { ownerId } });
    await prisma.user.deleteMany({ where: { id: ownerId } });
  }
  await prisma.$disconnect();
}
