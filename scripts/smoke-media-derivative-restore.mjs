import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DecodeLimiter, processImage } from "../apps/web/src/server/media/image-pipeline.ts";
import { MediaDerivativeService } from "../apps/web/src/server/media/derivative-service.ts";
import { animatedGif } from "../apps/web/src/server/media/testing/gif-fixtures.ts";
import { MediaStorage } from "../apps/web/src/server/media/storage.ts";

const sourceUrl = process.env.SOURCE_DATABASE_URL;
const restoreUrl = process.env.RESTORE_DATABASE_URL;
const sourceRoot = process.env.SOURCE_MEDIA_STORAGE_DIR;
const restoreRoot = process.env.RESTORE_MEDIA_STORAGE_DIR;
if (!sourceUrl || !restoreUrl || !sourceRoot || !restoreRoot) {
  throw new Error("SOURCE_DATABASE_URL, RESTORE_DATABASE_URL, SOURCE_MEDIA_STORAGE_DIR and RESTORE_MEDIA_STORAGE_DIR are required");
}
if (sourceUrl === restoreUrl || sourceRoot === restoreRoot) {
  throw new Error("Restore targets must differ from the source");
}
if (!isAbsolute(sourceRoot) || !isAbsolute(restoreRoot)) {
  throw new Error("Media storage directories must be absolute");
}

const backup = await mkdtemp(join(tmpdir(), "media-derivative-restore-"));
const dump = join(backup, "fixture.dump");
const archive = join(backup, "media.tar");
const source = new PrismaClient({ datasources: { db: { url: sourceUrl } } });
let target;
let ownerId;
let deckId;
let mediaId;
let storageKey;

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`ok - ${message}`);
}

async function run(command, args) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "inherit"] });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve(undefined);
      else reject(new Error(`${command} exited with ${code}`));
    });
  });
}

async function cleanup(client) {
  if (!client) return;
  try {
    if (mediaId) await client.media.deleteMany({ where: { id: mediaId } });
    if (deckId) await client.deck.deleteMany({ where: { id: deckId } });
    if (ownerId) await client.user.deleteMany({ where: { id: ownerId } });
  } catch {}
}

try {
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
      email: `derivative-restore-${Date.now()}@example.test`,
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
  await mkdir(restoreRoot, { recursive: true });
  await run("pg_restore", ["--clean", "--if-exists", `--dbname=${restoreUrl}`, dump]);
  await run("tar", ["--extract", `--file=${archive}`, "--directory", restoreRoot]);

  target = new PrismaClient({ datasources: { db: { url: restoreUrl } } });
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
  await source.$disconnect();
  if (storageKey) {
    await rm(join(sourceRoot, storageKey), { force: true });
    await rm(join(restoreRoot, storageKey), { force: true });
  }
  await rm(backup, { recursive: true, force: true });
}
