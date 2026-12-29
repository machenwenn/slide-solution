import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";
import { authorizeMediaRead } from "../../../apps/web/src/server/media/access.ts";
import { getMediaConfig } from "../../../apps/web/src/server/media/config.ts";
import { MediaImportService } from "../../../apps/web/src/server/media/import-service.ts";
import { listOrphanedSessionMediaReferences, MediaServiceError } from "../../../apps/web/src/server/media/lifecycle.ts";
import { PrismaMediaAccessStore } from "../../../apps/web/src/server/media/prisma-access-store.ts";
import { PrismaMediaImportStore } from "../../../apps/web/src/server/media/prisma-import-store.ts";
import { MediaStorage } from "../../../apps/web/src/server/media/storage.ts";
import { prisma } from "../../../apps/web/src/server/db.ts";

const require = createRequire(new URL("../../../apps/web/package.json", import.meta.url));
const sharp = require("sharp");

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`ok - ${message}`);
}

async function expectCode(promise, code, message) {
  try {
    await promise;
  } catch (error) {
    check(error instanceof MediaServiceError && error.code === code, message);
    return;
  }
  throw new Error(`Expected ${code}: ${message}`);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const directory = await mkdtemp(join(tmpdir(), "slide-media-smoke-"));
  process.env.MEDIA_STORAGE_DIR = directory;
  const storage = new MediaStorage(directory);
  const service = new MediaImportService(new PrismaMediaImportStore(), storage, getMediaConfig());
  const suffix = randomUUID();
  let owner;
  let other;
  let deck;
  let otherDeck;
  let session;
  let assetId;
  try {
    const blockedParent = join(directory, "not-a-directory");
    await writeFile(blockedParent, "x");
    await expectCode(
      new MediaStorage(join(blockedParent, "child")).writeAtomic(randomUUID(), Buffer.from("x")),
      "MEDIA_STORAGE_UNAVAILABLE",
      "unavailable disk is rejected",
    );

    owner = await prisma.user.create({
      data: { email: `media-owner-${suffix}@example.test`, passwordHash: "local-smoke" },
    });
    other = await prisma.user.create({
      data: { email: `media-other-${suffix}@example.test`, passwordHash: "local-smoke" },
    });
    deck = await prisma.deck.create({ data: { title: "Media smoke", ownerId: owner.id } });
    otherDeck = await prisma.deck.create({ data: { title: "Other media smoke", ownerId: other.id } });
    const baselineFiles = (await storage.inventory()).length;
    const png = await sharp({
      create: { width: 320, height: 180, channels: 4, background: { r: 66, g: 85, b: 255, alpha: 0.8 } },
    }).png().toBuffer();
    const input = {
      ownerId: owner.id,
      deckId: deck.id,
      operationKey: randomUUID(),
      data: png,
    };
    const [first, second] = await Promise.all([
      service.importMedia(input),
      service.importMedia(input),
    ]);
    assetId = first.assetId;
    check(second.assetId === assetId, "concurrent identical import returns one asset id");
    check(await prisma.media.count({ where: { id: assetId } }) === 1, "concurrent import creates one media row");
    check((await storage.inventory()).length === baselineFiles + 1, "concurrent import creates one final file");
    const originalBytes = await storage.read((await prisma.media.findUniqueOrThrow({ where: { id: assetId } })).storageKey);
    check(Object.keys(first).sort().join(",") === "assetId,height,mime,width", "descriptor exposes only common fields");

    const oriented = await sharp({
      create: { width: 80, height: 40, channels: 3, background: "red" },
    }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const orientedResult = await service.importMedia({
      ...input,
      operationKey: randomUUID(),
      data: oriented,
    });
    check(
      orientedResult.width === 40 && orientedResult.height === 80 && orientedResult.mime === "image/jpeg",
      "EXIF orientation is applied before descriptor dimensions",
    );

    const staticWebp = await sharp({
      create: { width: 64, height: 32, channels: 4, background: { r: 20, g: 40, b: 60, alpha: 0.5 } },
    }).webp().toBuffer();
    const webpResult = await service.importMedia({
      ...input,
      operationKey: randomUUID(),
      data: staticWebp,
    });
    check(webpResult.mime === "image/webp", "static WebP is accepted");

    await expectCode(
      service.importMedia({
        ...input,
        operationKey: randomUUID(),
        data: Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"></svg>"),
      }),
      "MEDIA_UNSUPPORTED_FORMAT",
      "SVG is rejected by decoded format",
    );
    await expectCode(
      service.importMedia({ ...input, operationKey: randomUUID(), data: Buffer.from("not an image") }),
      "MEDIA_DECODE_FAILED",
      "truncated data is rejected",
    );
    await expectCode(
      new MediaImportService(new PrismaMediaImportStore(), storage, { ...getMediaConfig(), maxInputBytes: 16 }).importMedia({
        ...input,
        operationKey: randomUUID(),
        data: Buffer.alloc(17),
      }),
      "MEDIA_TOO_LARGE",
      "input byte bound is enforced",
    );
    const excessPixels = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "blue" },
    }).png().toBuffer();
    await expectCode(
      new MediaImportService(new PrismaMediaImportStore(), storage, { ...getMediaConfig(), maxInputPixels: 9999 }).importMedia({
        ...input,
        operationKey: randomUUID(),
        data: excessPixels,
      }),
      "MEDIA_PIXELS_EXCEEDED",
      "input pixel bound is enforced",
    );
    await expectCode(
      service.importMedia({ ...input, data: Buffer.from("different") }),
      "MEDIA_OPERATION_CONFLICT",
      "same key with different bytes is rejected",
    );
    await expectCode(
      service.importMedia({ ...input, ownerId: other.id, operationKey: randomUUID() }),
      "MEDIA_NOT_FOUND",
      "another account cannot import into the deck",
    );

    const slide = await prisma.slide.create({
      data: {
        deckId: deck.id,
        position: 0,
        type: "content",
        data: { type: "content", title: "Frozen title", body: "Frozen body" },
        imageId: assetId,
        speakerNotes: "Private frozen note",
      },
    });
    session = await prisma.gameSession.create({
      data: { deckId: deck.id, hostId: owner.id, pin: "942781" },
    });
    const frozen = await prisma.sessionSlide.findUniqueOrThrow({
      where: { sessionId_id: { sessionId: session.id, id: slide.id } },
    });
    check(frozen.mediaId === assetId && frozen.imageId === assetId, "launch binds the frozen slide to media");
    check(frozen.speakerNotes === "Private frozen note", "launch preserves the private note");

    await prisma.deck.delete({ where: { id: deck.id } });
    const retained = await prisma.media.findUniqueOrThrow({ where: { id: assetId } });
    check(retained.ownerId === owner.id && retained.ownerDeckId === null, "deck deletion retains owner and clears provenance");
    const afterDelete = await prisma.sessionSlide.findUniqueOrThrow({
      where: { sessionId_id: { sessionId: session.id, id: slide.id } },
    });
    check(afterDelete.data.title === "Frozen title" && afterDelete.speakerNotes === "Private frozen note", "deck deletion leaves frozen content and notes unchanged");

    await prisma.gameSession.update({
      where: { id: session.id },
      data: { status: "running", phase: "show", currentSlideIndex: 0 },
    });
    const restarted = new PrismaClient();
    try {
      const hostGrant = await restarted.$transaction((tx) =>
        authorizeMediaRead(new PrismaMediaAccessStore(tx), {
          kind: "sessionHost",
          userId: owner.id,
          sessionId: session.id,
        }, assetId),
      );
      check((await storage.read(hostGrant.storageKey)).equals(originalBytes), "new Prisma client reads identical historical bytes");
      await expectCode(
        restarted.$transaction((tx) =>
          authorizeMediaRead(new PrismaMediaAccessStore(tx), {
            kind: "owner",
            userId: other.id,
          }, assetId),
        ),
        "MEDIA_NOT_FOUND",
        "another account cannot read private media",
      );
      const publicGrant = await restarted.$transaction((tx) =>
        authorizeMediaRead(new PrismaMediaAccessStore(tx), {
          kind: "sessionView",
          pin: session.pin,
          sessionId: session.id,
          slideId: slide.id,
        }, assetId),
      );
      check(publicGrant.descriptor.assetId === assetId, "current public slide can read without the source deck");
      await expectCode(
        restarted.$transaction((tx) =>
          authorizeMediaRead(new PrismaMediaAccessStore(tx), {
            kind: "sessionHost",
            userId: other.id,
            sessionId: session.id,
          }, assetId),
        ),
        "MEDIA_NOT_FOUND",
        "another host cannot read the historical session",
      );
      await restarted.gameSession.update({ where: { id: session.id }, data: { status: "ended", phase: "ended" } });
      await expectCode(
        restarted.$transaction((tx) =>
          authorizeMediaRead(new PrismaMediaAccessStore(tx), {
            kind: "sessionView",
            pin: session.pin,
            sessionId: session.id,
            slideId: slide.id,
          }, assetId),
        ),
        "MEDIA_NOT_FOUND",
        "ended session is not publicly readable",
      );
    } finally {
      await restarted.$disconnect();
    }
    check((await listOrphanedSessionMediaReferences(prisma)).length === 0, "orphan report has no false positive");
    console.log("Media smoke passed");
  } finally {
    if (session) await prisma.gameSession.deleteMany({ where: { id: session.id } });
    await prisma.mediaImportOperation.deleteMany({ where: { ownerId: owner?.id ?? "none" } });
    if (owner) await prisma.media.deleteMany({ where: { ownerId: owner.id } });
    if (otherDeck) await prisma.deck.deleteMany({ where: { id: otherDeck.id } });
    await prisma.user.deleteMany({ where: { id: { in: [owner?.id, other?.id].filter(Boolean) } } });
    await prisma.$disconnect();
    await rm(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
