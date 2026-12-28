import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { listContentMigrationInventory } from "../apps/web/src/server/content-migration-inventory.ts";
import {
  captureContentMigrationSnapshot,
  verifyContentMigration,
} from "../apps/web/src/server/content-migration-verification.ts";
import { MediaStorage } from "../apps/web/src/server/media/storage.ts";
import { mediaV2, titleV2 } from "./content-migration-fixtures.mjs";
import { compatibleRestoreSql } from "./content-migration-restore-sql.mjs";

if (process.env.CONTENT_MIGRATION_RESTORE_DISPOSABLE !== "true") {
  throw new Error("Content migration restore smoke requires an explicitly disposable database");
}

const sourceUrl = process.env.SOURCE_DATABASE_URL;
const restoreUrl = process.env.RESTORE_DATABASE_URL;
const sourceParent = process.env.SOURCE_MEDIA_STORAGE_DIR;
const restoreParent = process.env.RESTORE_MEDIA_STORAGE_DIR;
const sourceConfirmation = process.env.SOURCE_DATABASE_CONFIRMATION;
const restoreConfirmation = process.env.RESTORE_DATABASE_CONFIRMATION;
if (!sourceUrl || !restoreUrl || !sourceParent || !restoreParent ||
  !sourceConfirmation || !restoreConfirmation) {
  throw new Error("Distinct source and restore database and storage attestations are required");
}
if (sourceUrl === restoreUrl || sourceParent === restoreParent) {
  throw new Error("Restore targets must differ from the source");
}
if (!isAbsolute(sourceParent) || !isAbsolute(restoreParent)) {
  throw new Error("Media storage directories must be absolute");
}

const root = resolve(import.meta.dirname, "..");
const backup = await mkdtemp(join(tmpdir(), "content-migration-restore-"));
const backupId = randomUUID();
let source;
let target;
let targetConfirmation;
let sourceRoot;
let restoreRoot;
let ownerId = null;
let storageKey = null;

async function run(command, args, options = {}) {
  await new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      stdio: ["ignore", "ignore", "inherit"],
      ...options,
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolvePromise(undefined);
      else reject(new Error(`${command} exited with ${code}`));
    });
  });
}

async function confirmDatabase(client, expected) {
  const rows = await client.$queryRaw`SELECT current_database() AS name`;
  assert.equal(rows[0]?.name, expected);
  return rows[0]?.name;
}

async function createMediaSlide(deck, position, prefix, mediaId, version, speakerNotes) {
  const slide = await source.slide.create({
    data: {
      deckId: deck.id,
      position,
      type: "content",
      data: mediaV2(prefix, mediaId),
      speakerNotes,
      version,
    },
  });
  const image = Object.values(slide.data.graphic.elements)
    .find((element) => element.role === "image");
  assert.equal(image?.kind, "image");
  assert.equal(image.assetId, mediaId);
  await source.slideMediaReference.create({
    data: { slideId: slide.id, elementId: image.id, mediaId },
  });
  return slide;
}

async function cleanup(client) {
  if (!client || !ownerId) return;
  try {
    await client.gameSession.deleteMany({ where: { hostId: ownerId } });
    await client.mediaImportOperation.deleteMany({ where: { ownerId } });
    await client.deck.deleteMany({ where: { ownerId } });
    await client.media.deleteMany({ where: { ownerId } });
    await client.user.deleteMany({ where: { id: ownerId } });
  } catch {}
}

try {
  source = new PrismaClient({ datasources: { db: { url: sourceUrl } } });
  targetConfirmation = new PrismaClient({ datasources: { db: { url: restoreUrl } } });
  const sourceDatabase = await confirmDatabase(source, sourceConfirmation);
  const restoreDatabase = await confirmDatabase(targetConfirmation, restoreConfirmation);
  assert.notEqual(sourceDatabase, restoreDatabase);
  await targetConfirmation.$disconnect();
  targetConfirmation = null;
  await mkdir(sourceParent, { recursive: true });
  await mkdir(restoreParent, { recursive: true });
  sourceRoot = await mkdtemp(join(sourceParent, "case-"));
  restoreRoot = await mkdtemp(join(restoreParent, "case-"));

  const original = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  storageKey = randomUUID();
  const sourceStorage = new MediaStorage(sourceRoot);
  await sourceStorage.writeAtomic(storageKey, original);
  const owner = await source.user.create({
    data: {
      email: `content-restore-${randomUUID()}@example.test`,
      passwordHash: "synthetic-only",
      authVersion: 0,
    },
  });
  ownerId = owner.id;
  const deck = await source.deck.create({
    data: { title: "Synthetic restore deck", ownerId },
  });
  const otherDeck = await source.deck.create({
    data: { title: "Synthetic restore shared deck", ownerId },
  });
  const media = await source.media.create({
    data: {
      id: randomUUID(),
      path: storageKey,
      storageKey,
      mime: "image/png",
      size: original.byteLength,
      width: 1,
      height: 1,
      state: "ready",
      ownerId,
      ownerDeckId: deck.id,
    },
  });
  await createMediaSlide(
    deck,
    0,
    `restore-main-${randomUUID()}`,
    media.id,
    3,
    "Preserve restored main note",
  );
  await source.slide.create({
    data: {
      deckId: deck.id,
      position: 1,
      type: "content",
      data: titleV2(`restore-plain-${randomUUID()}`),
      speakerNotes: "Preserve restored plain note",
      version: 4,
    },
  });
  await createMediaSlide(
    otherDeck,
    0,
    `restore-shared-${randomUUID()}`,
    media.id,
    7,
    "Preserve restored shared note",
  );
  await source.mediaImportOperation.create({
    data: {
      ownerId,
      key: randomUUID(),
      deckId: deck.id,
      payloadHash: randomUUID(),
      reservedBytes: 17,
      state: "processing",
    },
  });
  await source.gameSession.create({
    data: {
      deckId: deck.id,
      hostId: ownerId,
      pin: String(randomInt(100000, 1000000)),
      status: "ended",
      endedAt: new Date(),
    },
  });
  const sourceSnapshot = await captureContentMigrationSnapshot(source, ownerId);
  assert.equal(sourceSnapshot.slides.length, 3);
  assert.equal(sourceSnapshot.slideReferences.length, 2);
  assert.equal(sourceSnapshot.frozenSlides.length, 2);
  assert.equal(sourceSnapshot.frozenReferences.length, 1);
  assert.equal(sourceSnapshot.mediaImports.length, 1);

  const digest = createHash("sha256").update(original).digest("hex");
  const manifestName = `${backupId}.json`;
  await writeFile(join(sourceRoot, manifestName), JSON.stringify({
    backupId,
    media: { storageKey, sha256: digest },
  }), { mode: 0o600 });
  const dump = join(backup, `${backupId}.dump`);
  const archive = join(backup, `${backupId}.files.tar`);
  await run("pg_dump", ["--format=custom", `--dbname=${sourceUrl}`, `--file=${dump}`]);
  await run("tar", ["--create", `--file=${archive}`, "--directory", sourceRoot, "."]);
  const plainDump = join(backup, `${backupId}.sql`);
  const compatibleDump = join(backup, `${backupId}.compatible.sql`);
  await run("pg_restore", ["--format=plain", `--file=${plainDump}`, dump]);
  await writeFile(
    compatibleDump,
    compatibleRestoreSql(await readFile(plainDump, "utf8")),
    { mode: 0o600 },
  );
  await run("psql", [
    "--no-psqlrc",
    "--set=ON_ERROR_STOP=1",
    `--dbname=${restoreUrl}`,
    `--file=${compatibleDump}`,
  ]);
  await run("tar", ["--extract", `--file=${archive}`, "--directory", restoreRoot]);
  await run("pnpm", ["exec", "prisma", "migrate", "status"], {
    env: { ...process.env, DATABASE_URL: restoreUrl },
  });

  target = new PrismaClient({ datasources: { db: { url: restoreUrl } } });
  await confirmDatabase(target, restoreConfirmation);
  const restoredSnapshot = await captureContentMigrationSnapshot(target, ownerId);
  const verification = verifyContentMigration(sourceSnapshot, restoredSnapshot);
  assert.equal(verification.decision, "GO", JSON.stringify(verification));
  assert.deepEqual(verification.counts.documents, {
    migrated: 0,
    current: 3,
    preserved: 0,
    nonContent: 0,
  });
  assert.deepEqual(verification.counts.rows.slideReferences, { before: 2, after: 2 });
  assert.deepEqual(verification.counts.rows.frozenSlides, { before: 2, after: 2 });
  assert.deepEqual(verification.counts.rows.frozenReferences, { before: 1, after: 1 });
  assert.deepEqual(verification.counts.rows.mediaImports, { before: 1, after: 1 });
  assert.deepEqual(verification.counts.mediaQuotaOwners, { before: 1, after: 1 });

  const restoredStorage = new MediaStorage(restoreRoot);
  const restoredBytes = await restoredStorage.read(storageKey);
  assert.equal(restoredBytes.equals(original), true);
  const restoredDigest = createHash("sha256").update(restoredBytes).digest("hex");
  const manifest = JSON.parse(await readFile(join(restoreRoot, manifestName), "utf8"));
  assert.equal(manifest.backupId, backupId);
  assert.equal(manifest.media.storageKey, storageKey);
  assert.equal(manifest.media.sha256, digest);
  assert.equal(restoredDigest, digest);
  const inventory = await listContentMigrationInventory(target);
  assert.equal(inventory.decision, "GO");
  assert.equal(inventory.counts.convertibleDocuments, 0);
  assert.equal(inventory.counts.currentDocuments, 3);
  assert.equal(inventory.counts.exceptionDocuments, 0);
  assert.equal(inventory.counts.conflictDocuments, 0);
  console.log("Content migration restore smoke passed: schema, semantic snapshots, quotas, frozen relations, and synthetic media bytes verified");
} finally {
  await cleanup(target);
  await cleanup(source);
  if (target) await target.$disconnect();
  if (source) await source.$disconnect();
  if (targetConfirmation) await targetConfirmation.$disconnect();
  if (sourceRoot) await rm(sourceRoot, { recursive: true, force: true });
  if (restoreRoot) await rm(restoreRoot, { recursive: true, force: true });
  await rm(backup, { recursive: true, force: true });
}
