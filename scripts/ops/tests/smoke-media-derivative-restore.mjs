import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DecodeLimiter, processImage } from "../../../apps/web/src/server/media/image-pipeline.ts";
import { MediaDerivativeService } from "../../../apps/web/src/server/media/derivative-service.ts";
import { animatedGif } from "../../../apps/web/src/server/media/testing/gif-fixtures.ts";
import { MediaStorage } from "../../../apps/web/src/server/media/storage.ts";

if (process.env.MEDIA_DERIVATIVE_RESTORE_DISPOSABLE !== "true") {
  throw new Error("Media derivative restore smoke requires an explicitly disposable environment");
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
if (!isAbsolute(sourceParent) || !isAbsolute(restoreParent)) {
  throw new Error("Media storage directories must be absolute");
}

function isNestedPath(parent, child) {
  const rel = resolve(child).startsWith(resolve(parent) + sep);
  return rel;
}

const backup = await mkdtemp(join(tmpdir(), "media-derivative-restore-"));
const dump = join(backup, "fixture.dump");
const archive = join(backup, "media.tar");
let source;
let target;
let targetConfirmation;
let sourceRoot;
let restoreRoot;
let ownerId;
let deckId;
let mediaId;
let storageKey;

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`ok - ${message}`);
}

async function run(command, args) {
  await new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "inherit"] });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolvePromise(undefined);
      else reject(new Error(`${command} exited with ${code}`));
    });
  });
}

async function confirmDatabase(client, expected) {
  const rows = await client.$queryRaw`SELECT current_database() AS name`;
  assert.equal(rows[0]?.name, expected, "Connected database name does not match the confirmed attestation");
  return rows[0]?.name;
}

async function assertTargetEmpty(client) {
  const userCount = await client.user.count();
  const deckCount = await client.deck.count();
  const mediaCount = await client.media.count();
  assert.equal(userCount, 0, "Restore target contains existing users; refusing destructive restore on a non-disposable database");
  assert.equal(deckCount, 0, "Restore target contains existing decks; refusing destructive restore on a non-disposable database");
  assert.equal(mediaCount, 0, "Restore target contains existing media; refusing destructive restore on a non-disposable database");
}

async function cleanup(client) {
  if (!client || !ownerId) return;
  try {
    if (mediaId) await client.media.deleteMany({ where: { id: mediaId } });
    if (deckId) await client.deck.deleteMany({ where: { id: deckId } });
    await client.user.deleteMany({ where: { id: ownerId } });
  } catch {}
}

try {
  source = new PrismaClient({ datasources: { db: { url: sourceUrl } } });
  targetConfirmation = new PrismaClient({ datasources: { db: { url: restoreUrl } } });
  const sourceDatabase = await confirmDatabase(source, sourceConfirmation);
  const restoreDatabase = await confirmDatabase(targetConfirmation, restoreConfirmation);
  assert.notEqual(sourceDatabase, restoreDatabase, "Source and restore databases must be distinct");
  await assertTargetEmpty(targetConfirmation);
  await targetConfirmation.$disconnect();
  targetConfirmation = null;

  await mkdir(sourceParent, { recursive: true });
  await mkdir(restoreParent, { recursive: true });
  const resolvedSourceParent = await realpath(sourceParent);
  const resolvedRestoreParent = await realpath(restoreParent);
  assert.notEqual(resolvedSourceParent, resolvedRestoreParent, "Source and restore storage parents must resolve to distinct directories");
  assert.equal(isNestedPath(resolvedSourceParent, resolvedRestoreParent), false, "Restore storage must not be nested inside source storage");
  assert.equal(isNestedPath(resolvedRestoreParent, resolvedSourceParent), false, "Source storage must not be nested inside restore storage");
  sourceRoot = await mkdtemp(join(resolvedSourceParent, "case-"));
  restoreRoot = await mkdtemp(join(resolvedRestoreParent, "case-"));

  const normalized = await processImage(await animatedGif(64, 32), {
    maxInputBytes: 10 * 1024 * 1024,
    maxInputPixels: 24_000_000,
    maxOutputLongSide: 2560,
    maxAnimationFrames: 200,
  }, new DecodeLimiter(1));
  storageKey = randomUUID();
  mediaId = randomUUID();
  const sourceStorage = new MediaStorage(sourceRoot);
  await sourceStorage.writeAtomic(storageKey, normalized.data);
  const owner = await source.user.create({
    data: {
      email: `derivative-restore-${randomUUID()}@example.test`,
      passwordHash: "disabled",
      decks: { create: { title: "Derivative restore fixture" } },
    },
    include: { decks: true },
  });
  ownerId = owner.id;
  deckId = owner.decks[0]?.id;
  if (!deckId) throw new Error("Missing fixture deck");
  await source.media.create({
    data: {
      id: mediaId,
      path: storageKey,
      storageKey,
      mime: normalized.mime,
      size: normalized.data.byteLength,
      width: normalized.width,
      height: normalized.height,
      state: "ready",
      ownerId,
      ownerDeckId: deckId,
    },
  });

  const derivativeConfig = {
    maxInputPixels: 24_000_000,
    maxOutputLongSide: 2560,
    maxDecodeConcurrency: 2,
  };
  const sourceDerivatives = new MediaDerivativeService({
    storageDir: sourceRoot,
    ...derivativeConfig,
  });
  const thumbnail = await sourceDerivatives.read(storageKey, normalized.mime, { kind: "thumbnail", width: 320 });
  const staticFrame = await sourceDerivatives.read(storageKey, normalized.mime, { kind: "static" });
  const original = await sourceStorage.read(storageKey);

  await run("pg_dump", ["--format=custom", `--dbname=${sourceUrl}`, `--file=${dump}`]);
  await run("tar", ["--create", `--file=${archive}`, "--directory", sourceRoot, "."]);
  await run("pg_restore", ["--clean", "--if-exists", `--dbname=${restoreUrl}`, dump]);
  await run("tar", ["--extract", `--file=${archive}`, "--directory", restoreRoot]);

  target = new PrismaClient({ datasources: { db: { url: restoreUrl } } });
  await confirmDatabase(target, restoreConfirmation);
  const restored = await target.media.findUniqueOrThrow({ where: { id: mediaId } });
  check(restored.ownerId === ownerId && restored.ownerDeckId === deckId, "database ownership and provenance survive coordinated restore");
  check(restored.size === normalized.data.byteLength, "database quota bytes survive coordinated restore");
  const restoredStorage = new MediaStorage(restoreRoot);
  check((await restoredStorage.read(storageKey)).equals(original), "original normalized bytes survive coordinated restore");

  const restoredDerivatives = new MediaDerivativeService({
    storageDir: restoreRoot,
    ...derivativeConfig,
  });
  const restoredThumbnail = await restoredDerivatives.read(storageKey, restored.mime, { kind: "thumbnail", width: 320 });
  const restoredStatic = await restoredDerivatives.read(storageKey, restored.mime, { kind: "static" });
  check(restoredThumbnail.data.equals(thumbnail.data), "thumbnail is recreated byte-for-byte in an empty cache");
  check(restoredStatic.data.equals(staticFrame.data), "static frame is recreated byte-for-byte in an empty cache");
  check(await target.media.count({ where: { ownerId } }) === 1, "derivative recreation adds no Media row");
  const quota = await target.media.aggregate({ where: { ownerId }, _sum: { size: true } });
  check(quota._sum.size === normalized.data.byteLength, "derivative recreation does not change owner quota");
  console.log("Media derivative restore smoke passed");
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
