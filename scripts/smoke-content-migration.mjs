import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomInt, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { contentDataFromGraphic, contentGraphic } from "../packages/shared/src/index.ts";
import { listContentMigrationInventory } from "../apps/web/src/server/content-migration-inventory.ts";

if (process.env.CONTENT_MIGRATION_DISPOSABLE !== "true") {
  throw new Error("Content migration smoke requires an explicitly disposable database");
}

const root = resolve(import.meta.dirname, "..");
const cli = resolve(root, "scripts/migrate-content.mjs");
const prisma = new PrismaClient();
let ownerId = null;

function titleV1(prefix) {
  return contentDataFromGraphic(contentGraphic.createGraphicPreset("title", {
    labels: { title: "Synthetic title", subtitle: "Synthetic body" },
    createId: (role) => `${prefix}-${role}`,
  }));
}

function titleV2(prefix) {
  const source = contentGraphic.createGraphicPreset("title", {
    labels: { title: "Current title", subtitle: "Current body" },
    createId: (role) => `${prefix}-${role}`,
  });
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(source));
}

function mediaV1(prefix, assetId) {
  const preset = contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "Synthetic title", text: "Synthetic body", imageAlt: "Synthetic alt" },
    createId: (role) => `${prefix}-${role}`,
  });
  const image = preset.elements.image;
  if (image?.kind !== "image") throw new Error("Missing synthetic image");
  return contentDataFromGraphic(contentGraphic.validateGraphic({
    ...preset,
    elements: { ...preset.elements, image: { ...image, assetId } },
  }));
}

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

  let cursor = null;
  let completed = null;
  let migratedDocuments = 0;
  let attempts = 0;
  for (; attempts < 6; attempts += 1) {
    const args = [...applyArgs, "--batch-size", "1", "--max-batches", "1"];
    if (cursor !== null) args.push("--cursor", cursor);
    const report = runCli(args, 0);
    migratedDocuments += report.migratedDocuments;
    cursor = report.nextCursor;
    if (report.status === "completed") {
      completed = report;
      break;
    }
    assert.equal(report.status, "in-progress");
  }
  assert.equal(completed?.status, "completed");
  assert.equal(migratedDocuments, 2);
  assert.ok(attempts >= 2);

  const versionsAfterMigration = await prisma.slide.findMany({
    where: { deckId: deck.id },
    orderBy: { position: "asc" },
  });
  const repeated = runCli([...applyArgs, "--batch-size", "10"], 0);
  assert.equal(repeated.status, "completed");
  assert.equal(repeated.migratedDocuments, 0);
  assert.equal(repeated.currentDocuments, 3);
  assert.deepEqual(
    await prisma.slide.findMany({ where: { deckId: deck.id }, orderBy: { position: "asc" } }),
    versionsAfterMigration,
  );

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
  const relations = await prisma.slideMediaReference.findMany({
    where: { slide: { deckId: deck.id } },
  });
  assert.equal(relations.length, 1);
  assert.deepEqual(relations[0], {
    slideId: withMedia.id,
    elementId: `${mediaPrefix}-image`,
    mediaId: media.id,
  });
  assert.equal(relations.some((reference) => reference.slideId === plain.id), false);

  const frozenAfter = await prisma.sessionSlide.findMany({
    where: { sessionId: session.id },
    orderBy: { position: "asc" },
  });
  assert.deepEqual(frozenAfter, frozenBefore);
  const verification = await listContentMigrationInventory(prisma);
  assert.equal(verification.decision, "GO");
  assert.equal(verification.counts.convertibleDocuments, 0);
  assert.equal(verification.counts.currentDocuments, 3);
  assert.equal(verification.counts.exceptionDocuments, 0);
  assert.equal(verification.counts.conflictDocuments, 0);
  console.log("Content migration smoke passed: bounded resume, idempotence, media relations, and frozen snapshots verified");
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
