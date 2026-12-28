import {
  contentDataFromGraphic,
  contentGraphic,
  currentGraphicDocument,
  readContentSlide,
  type ContentSlideData,
} from "@slide-solution/shared";
import { describe, expect, it } from "vitest";
import {
  verifyContentMigration,
  type ContentMigrationSlideReferenceSnapshot,
  type ContentMigrationSlideSnapshot,
  type ContentMigrationSnapshot,
  type ContentMigrationMismatch,
} from "./content-migration-verification";

type DeepMutable<T> = T extends Date
  ? Date
  : T extends readonly (infer Item)[]
    ? DeepMutable<Item>[]
    : T extends object
      ? { -readonly [Key in keyof T]: DeepMutable<T[Key]> }
      : T;

type MutableSnapshot = DeepMutable<ContentMigrationSnapshot>;
type MutableSlide = DeepMutable<ContentMigrationSlideSnapshot>;

const createdAt = new Date("2026-01-02T03:04:05.000Z");
const ownerId = "owner-private";
const mediaId = "media-private";

function titleV1(prefix: string): ContentSlideData {
  return contentDataFromGraphic(contentGraphic.createGraphicPreset("title", {
    labels: { title: "Private V1 title", subtitle: "Private V1 body" },
    createId: (role) => `${prefix}-${role}`,
  }));
}

function titleV2(prefix: string): ContentSlideData {
  const source = contentGraphic.createGraphicPreset("title", {
    labels: { title: "Private current title", subtitle: "Private current body" },
    createId: (role) => `${prefix}-${role}`,
  });
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(source));
}

function mediaV1(prefix: string): ContentSlideData {
  const preset = contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "Private media title", text: "Private media body", imageAlt: "Private alt" },
    createId: (role) => `${prefix}-${role}`,
  });
  const image = Object.values(preset.elements).find((element) => element.role === "image");
  if (image?.kind !== "image") throw new Error("Missing image fixture");
  return contentDataFromGraphic(contentGraphic.validateGraphic({
    ...preset,
    elements: { ...preset.elements, [image.id]: { ...image, assetId: mediaId } },
  }));
}

function mediaV2(prefix: string): ContentSlideData {
  const source = contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "Private shared title", text: "Private shared body", imageAlt: "Private alt" },
    createId: (role) => `${prefix}-${role}`,
  });
  const image = Object.values(source.elements).find((element) => element.role === "image");
  if (image?.kind !== "image") throw new Error("Missing image fixture");
  const graphic = contentGraphic.validateGraphic({
    ...source,
    elements: { ...source.elements, [image.id]: { ...image, assetId: mediaId } },
  });
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(graphic));
}

function slide(
  id: string,
  deckId: string,
  position: number,
  data: unknown,
  version: number,
  timerSeconds: number | null = null,
  imageId: string | null = null,
  type = "content",
): MutableSlide {
  return {
    id,
    deckId,
    position,
    type,
    data,
    timerSeconds,
    imageId,
    speakerNotes: `Private note for ${id}`,
    version,
  };
}

function imageReference(slideId: string, data: unknown): ContentMigrationSlideReferenceSnapshot {
  const content = data as ContentSlideData;
  const graphic = currentGraphicDocument(content.graphic);
  if (!graphic) throw new Error("Missing graphic fixture");
  const image = Object.values(graphic.elements).find((element) => element.kind === "image");
  if (image?.kind !== "image" || !image.assetId) throw new Error("Missing image reference");
  return { slideId, elementId: image.id, mediaId: image.assetId };
}

function migratedSlide(source: MutableSlide): MutableSlide {
  const reading = readContentSlide({
    slideId: source.id,
    data: source.data as ContentSlideData,
    imageId: source.imageId,
  });
  if (reading.status !== "ready" || reading.source !== "v1") {
    throw new Error("Expected a ready V1 fixture");
  }
  return {
    ...source,
    data: reading.data,
    imageId: null,
    timerSeconds: null,
    version: source.version + 1,
  };
}

function healthySnapshots(): { before: MutableSnapshot; after: MutableSnapshot } {
  const plain = slide("slide-plain", "deck-private", 0, titleV1("plain"), 2, 45);
  const withMedia = slide(
    "slide-media",
    "deck-private",
    1,
    mediaV1("media"),
    3,
    50,
    mediaId,
  );
  const current = slide("slide-current", "deck-private", 2, titleV2("current"), 7, 30);
  const classic = slide("slide-classic", "deck-private", 3, {
    type: "content",
    title: "Private classic title",
    body: "Private classic body",
  }, 4, 20);
  const shared = slide(
    "slide-shared",
    "deck-other",
    0,
    mediaV2("shared"),
    8,
  );
  const nonContent = slide(
    "slide-quiz",
    "deck-private",
    4,
    { type: "quiz", question: "Private question", answers: [] },
    5,
    60,
    null,
    "quiz",
  );
  const sharedReference = imageReference(shared.id, shared.data);
  const before: MutableSnapshot = {
    decks: [
      {
        id: "deck-private",
        title: "Private deck",
        createdAt,
        version: 3,
        structureVersion: 2,
        ownerId,
      },
      {
        id: "deck-other",
        title: "Private other deck",
        createdAt,
        version: 1,
        structureVersion: 1,
        ownerId,
      },
    ],
    slides: [plain, withMedia, current, classic, shared, nonContent],
    media: [{
      id: mediaId,
      path: "/private/media/path",
      storageKey: "private-storage-key",
      mime: "image/png",
      size: 1234,
      width: 640,
      height: 480,
      state: "ready",
      createdAt,
      ownerId,
      ownerDeckId: "deck-private",
    }],
    mediaImports: [{
      ownerId,
      key: "private-operation-key",
      deckId: "deck-private",
      payloadHash: "private-payload-hash",
      assetId: "media-reserved",
      storageKey: "private-reserved-storage-key",
      reservedBytes: 50,
      state: "processing",
      errorCode: null,
      createdAt,
      updatedAt: createdAt,
    }],
    sessions: [{
      id: "session-private",
      deckId: "deck-private",
      deckTitle: "Private deck",
      hostId: ownerId,
      pin: "123456",
      status: "ended",
      createdAt,
      updatedAt: createdAt,
      phase: "ended",
      currentSlideIndex: null,
      phaseEndsAt: null,
      slideShownAt: null,
      startedAt: createdAt,
      endedAt: createdAt,
    }],
    frozenSlides: [
      {
        sessionId: "session-private",
        id: withMedia.id,
        position: withMedia.position,
        type: withMedia.type,
        data: withMedia.data,
        timerSeconds: withMedia.timerSeconds,
        imageId: mediaId,
        mediaId,
        speakerNotes: withMedia.speakerNotes,
      },
      {
        sessionId: "session-private",
        id: shared.id,
        position: shared.position,
        type: shared.type,
        data: shared.data,
        timerSeconds: null,
        imageId: null,
        mediaId: null,
        speakerNotes: shared.speakerNotes,
      },
    ],
    slideReferences: [sharedReference],
    frozenReferences: [{
      sessionId: "session-private",
      slideId: shared.id,
      elementId: sharedReference.elementId,
      mediaId: sharedReference.mediaId,
    }],
  };
  const after = structuredClone(before);
  after.slides = after.slides.map((row) =>
    row.id === plain.id || row.id === withMedia.id ? migratedSlide(row) : row);
  const migratedMedia = after.slides.find((row) => row.id === withMedia.id);
  if (!migratedMedia) throw new Error("Missing migrated media fixture");
  after.slideReferences.push(imageReference(migratedMedia.id, migratedMedia.data));
  return { before, after };
}

function slideById(snapshot: MutableSnapshot, id: string): MutableSlide {
  const row = snapshot.slides.find((candidate) => candidate.id === id);
  if (!row) throw new Error("Missing slide fixture");
  return row;
}

function first<T>(rows: readonly T[]): T {
  const row = rows[0];
  if (!row) throw new Error("Missing fixture row");
  return row;
}

function only<T>(rows: readonly T[]): T {
  const row = first(rows);
  if (rows.length !== 1) throw new Error("Expected one fixture row");
  return row;
}

function expectMismatch(
  before: ContentMigrationSnapshot,
  after: ContentMigrationSnapshot,
  category: ContentMigrationMismatch,
) {
  const report = verifyContentMigration(before, after);
  expect(report.decision).toBe("NO-GO");
  expect(report.mismatches[category]).toBeGreaterThan(0);
  return report;
}

describe("content migration verification", () => {
  it("accepts exact normalized migrations and preserves shared media and frozen rows", () => {
    const { before, after } = healthySnapshots();
    const original = structuredClone(before);
    const report = verifyContentMigration(before, after);
    expect(report).toMatchObject({
      mode: "verify",
      decision: "GO",
      writeAuthorized: false,
      counts: {
        documents: { migrated: 2, current: 2, preserved: 1, nonContent: 1 },
        rows: {
          decks: { before: 2, after: 2 },
          slides: { before: 6, after: 6 },
          media: { before: 1, after: 1 },
          mediaImports: { before: 1, after: 1 },
          sessions: { before: 1, after: 1 },
          frozenSlides: { before: 2, after: 2 },
          slideReferences: { before: 1, after: 2 },
          frozenReferences: { before: 1, after: 1 },
        },
        mediaQuotaOwners: { before: 1, after: 1 },
      },
    });
    expect(Object.values(report.mismatches).every((count) => count === 0)).toBe(true);
    expect(before).toEqual(original);
  });

  it("reports counts and technical categories without private values or semantic hashes", () => {
    const { before, after } = healthySnapshots();
    slideById(after, "slide-plain").speakerNotes = "Changed private note";
    const serialized = JSON.stringify(verifyContentMigration(before, after));
    for (const privateValue of [
      "Private",
      "private",
      "123456",
      "media-private",
      "shared-image",
      "slide-plain",
      "deck-private",
      "owner-private",
      "session-private",
    ]) {
      expect(serialized).not.toContain(privateValue);
    }
    expect(serialized).not.toMatch(/[a-f0-9]{64}/);
    expect(serialized).not.toContain("storageKey");
    expect(serialized).not.toContain("payloadHash");
  });

  it("uses semantic object comparison while preserving array order", () => {
    const { before, after } = healthySnapshots();
    const current = slideById(after, "slide-current");
    current.data = Object.fromEntries(Object.entries(current.data as object).reverse());
    expect(verifyContentMigration(before, after).decision).toBe("GO");

    const reordered = healthySnapshots();
    const currentReordered = slideById(reordered.after, "slide-current");
    const data = currentReordered.data as ContentSlideData;
    const graphic = currentGraphicDocument(data.graphic);
    if (graphic?.schemaVersion !== 2) throw new Error("Expected V2 fixture");
    currentReordered.data = {
      ...data,
      graphic: { ...graphic, elementOrder: [...graphic.elementOrder].reverse() },
    };
    expectMismatch(reordered.before, reordered.after, "slideData");
  });

  it.each([
    {
      category: "slideData" as const,
      mutate: (snapshot: MutableSnapshot) => {
        slideById(snapshot, "slide-plain").data = titleV2("changed");
      },
    },
    {
      category: "slideVersion" as const,
      mutate: (snapshot: MutableSnapshot) => {
        slideById(snapshot, "slide-plain").version += 1;
      },
    },
    {
      category: "slideImageAlias" as const,
      mutate: (snapshot: MutableSnapshot) => {
        slideById(snapshot, "slide-plain").imageId = mediaId;
      },
    },
    {
      category: "slideDuration" as const,
      mutate: (snapshot: MutableSnapshot) => {
        slideById(snapshot, "slide-plain").timerSeconds = 45;
      },
    },
    {
      category: "slideNotes" as const,
      mutate: (snapshot: MutableSnapshot) => {
        slideById(snapshot, "slide-plain").speakerNotes = "Changed private note";
      },
    },
    {
      category: "slidePosition" as const,
      mutate: (snapshot: MutableSnapshot) => {
        slideById(snapshot, "slide-plain").position += 1;
      },
    },
    {
      category: "slideDeck" as const,
      mutate: (snapshot: MutableSnapshot) => {
        slideById(snapshot, "slide-plain").deckId = "deck-other";
      },
    },
    {
      category: "slideType" as const,
      mutate: (snapshot: MutableSnapshot) => {
        slideById(snapshot, "slide-plain").type = "quiz";
      },
    },
  ])("detects $category changes", ({ category, mutate }) => {
    const { before, after } = healthySnapshots();
    mutate(after);
    expectMismatch(before, after, category);
  });

  it.each(["slide-current", "slide-classic"])(
    "refuses to rewrite the preserved %s source",
    (id) => {
      const { before, after } = healthySnapshots();
      slideById(after, id).data = titleV2("rewritten");
      expectMismatch(before, after, "slideData");
    },
  );

  it("detects changed and missing slide media relations", () => {
    const changed = healthySnapshots();
    const reference = changed.after.slideReferences.find((row) => row.slideId === "slide-shared");
    if (!reference) throw new Error("Missing shared reference");
    reference.mediaId = "media-other";
    expectMismatch(changed.before, changed.after, "slideRelations");

    const missing = healthySnapshots();
    missing.after.slideReferences = missing.after.slideReferences.filter(
      (reference) => reference.slideId !== "slide-media",
    );
    const report = expectMismatch(missing.before, missing.after, "slideRelations");
    expect(report.mismatches.missingRows).toBe(1);
  });

  it("detects media metadata and per-owner quota changes", () => {
    const metadata = healthySnapshots();
    only(metadata.after.media).size += 1;
    const metadataReport = expectMismatch(metadata.before, metadata.after, "media");
    expect(metadataReport.mismatches.mediaQuota).toBe(1);

    const reservation = healthySnapshots();
    only(reservation.after.mediaImports).reservedBytes += 1;
    const reservationReport = expectMismatch(
      reservation.before,
      reservation.after,
      "mediaImports",
    );
    expect(reservationReport.mismatches.mediaQuota).toBe(1);
  });

  it("detects frozen slide and frozen relation changes", () => {
    const frozenSlide = healthySnapshots();
    const frozen = frozenSlide.after.frozenSlides.find((row) => row.id === "slide-media");
    if (!frozen) throw new Error("Missing frozen slide");
    frozen.speakerNotes = "Changed frozen note";
    expectMismatch(frozenSlide.before, frozenSlide.after, "frozenSlides");

    const frozenReference = healthySnapshots();
    only(frozenReference.after.frozenReferences).mediaId = "media-other";
    expectMismatch(frozenReference.before, frozenReference.after, "frozenRelations");
  });

  it("detects missing and unexpected rows", () => {
    const { before, after } = healthySnapshots();
    after.slides = after.slides.filter((row) => row.id !== "slide-plain");
    after.decks.push({ ...first(after.decks), id: "deck-unexpected" });
    const report = expectMismatch(before, after, "slides");
    expect(report.mismatches.missingRows).toBe(1);
    expect(report.mismatches.unexpectedRows).toBe(1);
    expect(report.mismatches.decks).toBe(1);
  });

  it("does not expose snapshot values through verifier errors", () => {
    const { before, after } = healthySnapshots();
    only(after.media).storageKey = "another-private-storage-key";
    const report = verifyContentMigration(before, after);
    expect(JSON.stringify(report)).not.toContain("another-private-storage-key");
    expect(JSON.stringify(report)).not.toContain("/private/media/path");
  });
});
