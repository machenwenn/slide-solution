import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  contentDataFromGraphic,
  contentGraphic,
  currentGraphic,
  currentGraphicDocument,
} from "../packages/shared/src/index.ts";
import { authorizeMediaRead } from "../apps/web/src/server/media/access.ts";
import { listOrphanedSessionMediaReferences } from "../apps/web/src/server/media/lifecycle.ts";
import { PrismaMediaAccessStore } from "../apps/web/src/server/media/prisma-access-store.ts";
import { MediaStorage } from "../apps/web/src/server/media/storage.ts";
import { inspectGraphicMediaConcordance } from "../apps/web/src/server/graphic-media.ts";

function check(condition, message) {
  if (!condition) throw new Error(message);
  console.log(`ok - ${message}`);
}

async function expectCode(promise, code, message) {
  try {
    await promise;
  } catch (error) {
    check(error?.code === code || error?.data?.code === code, message);
    return;
  }
  throw new Error(`Expected ${code}: ${message}`);
}

function v1WithAsset(assetId) {
  const preset = contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "Frozen title", text: "Frozen body", imageAlt: "Frozen image" },
    createId: (role) => role,
  });
  const image = preset.elements.image;
  if (image?.kind !== "image") throw new Error("Missing V1 image");
  return contentDataFromGraphic(contentGraphic.validateGraphic({
    ...preset,
    elements: { ...preset.elements, image: { ...image, assetId } },
  }));
}

function convertedWithImages(data, additional) {
  const current = currentGraphic(data.graphic);
  if (!current) throw new Error("Missing V1 document");
  const converted = contentGraphic.convertGraphicV1ToV2(current);
  const image = converted.elements.image;
  if (image?.kind !== "image") throw new Error("Missing converted image");
  const elements = { ...converted.elements };
  const elementOrder = [...converted.elementOrder];
  const readingOrder = [...converted.readingOrder];
  additional.forEach(([id, assetId], index) => {
    elements[id] = {
      ...image,
      id,
      assetId,
      rect: { x: 80 + index * 40, y: 420, width: 320, height: 180 },
    };
    elementOrder.push(id);
    readingOrder.push(id);
  });
  return contentDataFromGraphic({ ...converted, elements, elementOrder, readingOrder });
}

function replaceAssets(data, replacements) {
  const current = currentGraphicDocument(data.graphic);
  if (current?.schemaVersion !== 2) throw new Error("Missing V2 document");
  const elements = { ...current.elements };
  for (const [id, assetId] of Object.entries(replacements)) {
    const element = elements[id];
    if (element?.kind !== "image") throw new Error(`Missing image ${id}`);
    elements[id] = { ...element, assetId };
  }
  return contentDataFromGraphic({ ...current, elements });
}

function emptyV2() {
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(
    contentGraphic.createGraphicPreset("title", {
      labels: { title: "Empty V2", subtitle: "No media" },
      createId: (role) => role,
    }),
  ));
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const directory = await mkdtemp(join(tmpdir(), "slide-graphic-v2-media-"));
  process.env.MEDIA_STORAGE_DIR = directory;
  process.env.MEDIA_API_ENABLED = "true";
  process.env.MEDIA_STORAGE_PERSISTENT = "true";
  process.env.GRAPHIC_WRITES_ENABLED = "true";
  process.env.CONTENT_GRAPHIC_V2_WRITES_ENABLED = "true";
  const prisma = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
  globalThis.prisma = prisma;
  const second = new PrismaClient();
  const { decksRouter } = await import("../apps/web/src/server/routers/decks.ts");
  const { sessionsRouter } = await import("../apps/web/src/server/routers/sessions.ts");
  const storage = new MediaStorage(directory);
  const suffix = randomUUID();
  const sessionIds = [];
  let owner;
  let other;
  let deck;
  let queryCount = 0;
  let pinLookupCount = 0;
  prisma.$on("query", (event) => {
    const command = event.query.trim().toUpperCase();
    if (command === "BEGIN" || command === "COMMIT" || command === "ROLLBACK") return;
    queryCount += 1;
    if (event.query.includes('SELECT "public"."GameSession"."id"') && event.query.includes('."pin" =')) {
      pinLookupCount += 1;
    }
  });
  const createMedia = async (ownerId, label, ownerDeckId = null) => {
    const storageKey = randomUUID();
    const bytes = Buffer.from(`${label}-${suffix}`);
    await storage.writeAtomic(storageKey, bytes);
    const row = await prisma.media.create({
      data: {
        path: storageKey,
        storageKey,
        mime: "image/png",
        size: bytes.length,
        width: 1,
        height: 1,
        state: "ready",
        ownerId,
        ownerDeckId,
      },
    });
    return { row, bytes };
  };
  const grant = (client, context, assetId) => client.$transaction((tx) =>
    authorizeMediaRead(new PrismaMediaAccessStore(tx), context, assetId));
  try {
    owner = await prisma.user.create({
      data: { email: `v2-owner-${suffix}@example.test`, passwordHash: "local-smoke" },
    });
    other = await prisma.user.create({
      data: { email: `v2-other-${suffix}@example.test`, passwordHash: "local-smoke" },
    });
    deck = await prisma.deck.create({ data: { title: "V2 cardinal", ownerId: owner.id } });
    const context = {
      user: {
        id: owner.id,
        email: owner.email,
        displayName: null,
        createdAt: owner.createdAt,
      },
      ip: "127.0.0.1",
    };
    const decks = decksRouter.createCaller(context);
    const sessions = sessionsRouter.createCaller(context);
    const x = await createMedia(owner.id, "x", deck.id);
    const y = await createMedia(owner.id, "y", deck.id);
    const z = await createMedia(owner.id, "z", deck.id);
    const foreign = await createMedia(other.id, "foreign");
    const v1 = v1WithAsset(x.row.id);
    const added = await decks.addSlide({
      id: deck.id,
      type: "content",
      data: v1,
      imageId: x.row.id,
      structureVersion: 0,
      operationKey: randomUUID(),
    });
    const slideId = added.id;
    await decks.updateSpeakerNote({
      deckId: deck.id,
      slideId,
      note: "Private frozen note",
      version: 0,
    });
    const classic = await decks.addSlide({
      id: deck.id,
      type: "content",
      data: { type: "content", title: "", body: "" },
      structureVersion: 1,
      operationKey: randomUUID(),
    });
    const empty = await decks.addSlide({
      id: deck.id,
      type: "content",
      data: emptyV2(),
      imageId: null,
      structureVersion: 2,
      operationKey: randomUUID(),
    });
    check(classic.imageId === null && empty.imageId === null, "classic and empty V2 aliases remain null");
    const v2 = convertedWithImages(v1, [
      ["b", x.row.id],
      ["c", y.row.id],
      ["empty-zone", null],
    ]);
    const converted = await decks.updateSlide({
      deckId: deck.id,
      slideId,
      data: v2,
      timerSeconds: null,
      imageId: null,
      version: 1,
    });
    check(converted.version === 2 && converted.imageId === null, "conversion writes V2 with a null singular alias");
    const sourceReferences = await prisma.slideMediaReference.findMany({
      where: { slideId },
      orderBy: { elementId: "asc" },
    });
    check(sourceReferences.length === 3, "A/X, B/X and C/Y produce three references");
    check(new Set(sourceReferences.map((row) => row.mediaId)).size === 2, "repeated X uses one medium and two zones");
    check(!sourceReferences.some((row) => row.elementId === "empty-zone"), "an empty zone produces no reference");

    const launch = async (slideVersion) => {
      queryCount = 0;
      pinLookupCount = 0;
      const result = await sessions.create({
        deckId: deck.id,
        deckVersion: 0,
        structureVersion: 3,
        slideVersions: { [slideId]: slideVersion, [classic.id]: 0, [empty.id]: 0 },
      });
      const count = queryCount - Math.max(0, pinLookupCount - 1);
      sessionIds.push(result.sessionId);
      return { ...result, queryCount: count };
    };
    const first = await launch(2);
    const firstFrozen = await prisma.sessionSlideMediaReference.findMany({
      where: { sessionId: first.sessionId },
    });
    check(firstFrozen.length === 3, "the first session freezes all three references");
    const firstSlide = await prisma.sessionSlide.findUniqueOrThrow({
      where: { sessionId_id: { sessionId: first.sessionId, id: slideId } },
    });
    check(firstSlide.imageId === null && firstSlide.mediaId === null, "frozen V2 singular aliases remain null");
    check(firstSlide.speakerNotes === "Private frozen note", "the frozen speaker note is preserved");
    await prisma.gameSession.update({
      where: { id: first.sessionId },
      data: { status: "ended", phase: "ended", pin: "111111" },
    });

    const updatedV2 = replaceAssets(v2, { image: z.row.id, b: null });
    const updated = await decks.updateSlide({
      deckId: deck.id,
      slideId,
      data: updatedV2,
      timerSeconds: null,
      imageId: null,
      version: 2,
    });
    check(updated.version === 3, "the live V2 replacement commits one new version");
    const secondSession = await launch(3);
    const secondFrozen = await prisma.sessionSlideMediaReference.findMany({
      where: { sessionId: secondSession.sessionId },
    });
    check(secondFrozen.length === 2, "the second session freezes Z and Y only");
    check(secondFrozen.some((row) => row.mediaId === z.row.id) && secondFrozen.some((row) => row.mediaId === y.row.id), "the second snapshot contains the replacement and retained medium");
    check(!secondFrozen.some((row) => row.mediaId === x.row.id), "the second snapshot cannot authorize X");
    check(first.queryCount === secondSession.queryCount, `launch queries stay grouped (${first.queryCount} vs ${secondSession.queryCount})`);
    const firstFrozenAfter = await prisma.sessionSlideMediaReference.findMany({
      where: { sessionId: first.sessionId },
    });
    check(firstFrozenAfter.length === 3 && firstFrozenAfter.some((row) => row.mediaId === x.row.id), "the first snapshot remains unchanged after replacement");
    await prisma.gameSession.update({
      where: { id: secondSession.sessionId },
      data: { status: "ended", phase: "ended", pin: "222222" },
    });

    const deleted = await decks.deleteSlide({
      deckId: deck.id,
      slideId,
      structureVersion: 3,
      operationKey: randomUUID(),
    });
    check(deleted.ok, "the source V2 slide can be deleted without touching snapshots");
    const restoreKey = randomUUID();
    const restored = await decks.restoreSlide({
      deckId: deck.id,
      structureVersion: 4,
      position: 0,
      type: "content",
      data: updatedV2,
      timerSeconds: null,
      speakerNotes: "Private frozen note",
      imageId: null,
      operationKey: restoreKey,
    });
    check(restored.id !== slideId && restored.speakerNotes === "Private frozen note", "restoration creates a new identity and preserves the note");
    const restoredReferences = await prisma.slideMediaReference.findMany({ where: { slideId: restored.id } });
    check(restoredReferences.length === 2, "restoration rebuilds references from the document");
    const replayed = await decks.restoreSlide({
      deckId: deck.id,
      structureVersion: 4,
      position: 0,
      type: "content",
      data: updatedV2,
      timerSeconds: null,
      speakerNotes: "Private frozen note",
      imageId: null,
      operationKey: restoreKey,
    });
    check(replayed.id === restored.id, "a lost restore response replays the same identity");
    check(await prisma.slideMediaReference.count({ where: { slideId: restored.id } }) === 2, "restore replay adds no duplicate reference");

    const foreignV2 = replaceAssets(updatedV2, { image: foreign.row.id });
    await expectCode(decks.updateSlide({
      deckId: deck.id,
      slideId: restored.id,
      data: foreignV2,
      timerSeconds: null,
      imageId: null,
      version: 0,
    }), "FORBIDDEN", "a third-party medium refuses the whole association");
    const afterForeign = await prisma.slide.findUniqueOrThrow({ where: { id: restored.id } });
    check(afterForeign.version === 0 && afterForeign.imageId === null, "third-party refusal leaves version and alias unchanged");
    check(await prisma.slideMediaReference.count({ where: { slideId: restored.id } }) === 2, "third-party refusal leaves relations unchanged");

    const baselineReport = await inspectGraphicMediaConcordance(prisma);
    await prisma.slideMediaReference.create({
      data: { slideId: restored.id, elementId: "rogue", mediaId: foreign.row.id },
    });
    const mismatch = await inspectGraphicMediaConcordance(prisma);
    check(
      mismatch.slideExcessReferences === baselineReport.slideExcessReferences + 1 &&
        mismatch.ownershipMismatches === baselineReport.ownershipMismatches + 1,
      "the concordance report counts excess and ownership mismatches without private payloads",
    );
    await prisma.slideMediaReference.delete({
      where: { slideId_elementId: { slideId: restored.id, elementId: "rogue" } },
    });
    const concordant = await inspectGraphicMediaConcordance(prisma);
    check(JSON.stringify(concordant) === JSON.stringify(baselineReport), "the concordance report returns to its baseline after repair");

    await prisma.sessionSlide.create({
      data: {
        sessionId: first.sessionId,
        id: "historical-missing",
        position: 99,
        type: "content",
        data: { type: "content", title: "Historical", body: "Missing media" },
        imageId: "historical-missing-media",
        mediaId: null,
      },
    });
    const orphans = await listOrphanedSessionMediaReferences(prisma);
    check(orphans.some((row) => row.imageId === "historical-missing-media" && row.elementId === null), "historical singular orphans retain their existing report path");

    await decks.delete({ id: deck.id });
    check(await prisma.slideMediaReference.count({ where: { slideId: restored.id } }) === 0, "deck deletion removes only live-slide projections");
    check(await prisma.sessionSlideMediaReference.count({ where: { sessionId: first.sessionId } }) === 3, "deck deletion retains the first frozen references");
    check(await prisma.sessionSlideMediaReference.count({ where: { sessionId: secondSession.sessionId } }) === 2, "deck deletion retains the second frozen references");
    const retained = await prisma.media.findUniqueOrThrow({ where: { id: x.row.id } });
    check(retained.ownerId === owner.id && retained.ownerDeckId === null, "deck deletion retains media ownership and clears provenance");
    const deletionBlocked = await second.media.delete({ where: { id: x.row.id } })
      .then(() => false)
      .catch(() => true);
    check(deletionBlocked && await second.media.findUnique({ where: { id: x.row.id } }) !== null, "physical deletion of referenced media is blocked");

    await second.gameSession.update({
      where: { id: first.sessionId },
      data: { status: "running", phase: "show", currentSlideIndex: 0 },
    });
    await second.gameSession.update({
      where: { id: secondSession.sessionId },
      data: { status: "running", phase: "show", currentSlideIndex: 0 },
    });
    const firstPublicX = await grant(second, {
      kind: "sessionView",
      pin: "111111",
      sessionId: first.sessionId,
      slideId,
    }, x.row.id);
    check((await storage.read(firstPublicX.storageKey)).equals(x.bytes), "the first public session reads its original X bytes");
    await expectCode(grant(second, {
      kind: "sessionView",
      pin: "222222",
      sessionId: secondSession.sessionId,
      slideId,
    }, x.row.id), "MEDIA_NOT_FOUND", "the second public session cannot read X through the same slide id");
    const secondPublicZ = await grant(second, {
      kind: "sessionView",
      pin: "222222",
      sessionId: secondSession.sessionId,
      slideId,
    }, z.row.id);
    check((await storage.read(secondPublicZ.storageKey)).equals(z.bytes), "the second public session reads replacement Z bytes");
    await expectCode(grant(second, {
      kind: "sessionView",
      pin: "111111",
      sessionId: first.sessionId,
      slideId,
    }, z.row.id), "MEDIA_NOT_FOUND", "the first public session cannot read replacement Z");

    const hostX = await grant(second, {
      kind: "sessionHost",
      userId: owner.id,
      sessionId: first.sessionId,
    }, x.row.id);
    check((await storage.read(hostX.storageKey)).equals(x.bytes), "the host reads historical X after deck deletion");
    await expectCode(grant(second, {
      kind: "sessionHost",
      userId: owner.id,
      sessionId: secondSession.sessionId,
    }, x.row.id), "MEDIA_NOT_FOUND", "historical host rights remain session-scoped");
    await expectCode(grant(second, {
      kind: "sessionHost",
      userId: other.id,
      sessionId: first.sessionId,
    }, x.row.id), "MEDIA_NOT_FOUND", "another host cannot read frozen bytes");
    console.log("Graphic V2 media smoke passed");
  } finally {
    await prisma.sessionSlideMediaReference.deleteMany({ where: { sessionId: { in: sessionIds } } }).catch(() => undefined);
    await prisma.gameSession.deleteMany({ where: { id: { in: sessionIds } } }).catch(() => undefined);
    if (deck) {
      await prisma.deck.deleteMany({ where: { id: deck.id } }).catch(() => undefined);
      await prisma.structuralOperation.deleteMany({ where: { deckId: deck.id } }).catch(() => undefined);
    }
    await prisma.slideMediaReference.deleteMany({ where: { media: { ownerId: { in: [owner?.id, other?.id].filter(Boolean) } } } }).catch(() => undefined);
    await prisma.media.deleteMany({ where: { ownerId: { in: [owner?.id, other?.id].filter(Boolean) } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: [owner?.id, other?.id].filter(Boolean) } } }).catch(() => undefined);
    await second.$disconnect();
    await prisma.$disconnect();
    await rm(directory, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
