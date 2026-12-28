import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  readContentSlide,
  type ContentSlideData,
} from "@slide-solution/shared";
import { stableStringify } from "../lib/deck-draft-store";
import { slideMediaReferences } from "./graphic-media";

export interface ContentMigrationDeckSnapshot {
  readonly id: string;
  readonly title: string;
  readonly createdAt: Date;
  readonly version: number;
  readonly structureVersion: number;
  readonly ownerId: string;
}

export interface ContentMigrationSlideSnapshot {
  readonly id: string;
  readonly deckId: string;
  readonly position: number;
  readonly type: string;
  readonly data: unknown;
  readonly timerSeconds: number | null;
  readonly imageId: string | null;
  readonly speakerNotes: string | null;
  readonly version: number;
}

export interface ContentMigrationMediaSnapshot {
  readonly id: string;
  readonly path: string;
  readonly storageKey: string | null;
  readonly mime: string;
  readonly size: number;
  readonly width: number | null;
  readonly height: number | null;
  readonly state: string;
  readonly createdAt: Date;
  readonly ownerId: string | null;
  readonly ownerDeckId: string | null;
}

export interface ContentMigrationMediaImportSnapshot {
  readonly ownerId: string;
  readonly key: string;
  readonly deckId: string;
  readonly payloadHash: string;
  readonly assetId: string | null;
  readonly storageKey: string | null;
  readonly reservedBytes: number;
  readonly state: string;
  readonly errorCode: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ContentMigrationSessionSnapshot {
  readonly id: string;
  readonly deckId: string | null;
  readonly deckTitle: string;
  readonly hostId: string;
  readonly pin: string;
  readonly status: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly phase: string;
  readonly currentSlideIndex: number | null;
  readonly phaseEndsAt: Date | null;
  readonly slideShownAt: Date | null;
  readonly startedAt: Date | null;
  readonly endedAt: Date | null;
}

export interface ContentMigrationFrozenSlideSnapshot {
  readonly sessionId: string;
  readonly id: string;
  readonly position: number;
  readonly type: string;
  readonly data: unknown;
  readonly timerSeconds: number | null;
  readonly imageId: string | null;
  readonly mediaId: string | null;
  readonly speakerNotes: string | null;
}

export interface ContentMigrationSlideReferenceSnapshot {
  readonly slideId: string;
  readonly elementId: string;
  readonly mediaId: string;
}

export interface ContentMigrationFrozenReferenceSnapshot {
  readonly sessionId: string;
  readonly slideId: string;
  readonly elementId: string;
  readonly mediaId: string;
}

export interface ContentMigrationSnapshot {
  readonly decks: readonly ContentMigrationDeckSnapshot[];
  readonly slides: readonly ContentMigrationSlideSnapshot[];
  readonly media: readonly ContentMigrationMediaSnapshot[];
  readonly mediaImports: readonly ContentMigrationMediaImportSnapshot[];
  readonly sessions: readonly ContentMigrationSessionSnapshot[];
  readonly frozenSlides: readonly ContentMigrationFrozenSlideSnapshot[];
  readonly slideReferences: readonly ContentMigrationSlideReferenceSnapshot[];
  readonly frozenReferences: readonly ContentMigrationFrozenReferenceSnapshot[];
}

export type ContentMigrationMismatch =
  | "missingRows"
  | "unexpectedRows"
  | "decks"
  | "slides"
  | "slideData"
  | "slideVersion"
  | "slideImageAlias"
  | "slideDuration"
  | "slideNotes"
  | "slidePosition"
  | "slideDeck"
  | "slideType"
  | "slideRelations"
  | "media"
  | "mediaImports"
  | "mediaQuota"
  | "sessions"
  | "frozenSlides"
  | "frozenRelations";

export interface ContentMigrationVerificationReport {
  readonly mode: "verify";
  readonly decision: "GO" | "NO-GO";
  readonly writeAuthorized: false;
  readonly counts: {
    readonly documents: {
      readonly migrated: number;
      readonly current: number;
      readonly preserved: number;
      readonly nonContent: number;
    };
    readonly rows: {
      readonly decks: { readonly before: number; readonly after: number };
      readonly slides: { readonly before: number; readonly after: number };
      readonly media: { readonly before: number; readonly after: number };
      readonly mediaImports: { readonly before: number; readonly after: number };
      readonly sessions: { readonly before: number; readonly after: number };
      readonly frozenSlides: { readonly before: number; readonly after: number };
      readonly slideReferences: { readonly before: number; readonly after: number };
      readonly frozenReferences: { readonly before: number; readonly after: number };
    };
    readonly mediaQuotaOwners: { readonly before: number; readonly after: number };
  };
  readonly mismatches: Record<ContentMigrationMismatch, number>;
}

interface MutableQuota {
  mediaRecords: number;
  mediaBytes: number;
  reservedBytes: number;
}

const mismatchKeys: readonly ContentMigrationMismatch[] = [
  "missingRows",
  "unexpectedRows",
  "decks",
  "slides",
  "slideData",
  "slideVersion",
  "slideImageAlias",
  "slideDuration",
  "slideNotes",
  "slidePosition",
  "slideDeck",
  "slideType",
  "slideRelations",
  "media",
  "mediaImports",
  "mediaQuota",
  "sessions",
  "frozenSlides",
  "frozenRelations",
];

function semanticValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(semanticValue);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, nested]) => [key, semanticValue(nested)]),
    );
  }
  return value;
}

function semanticFingerprint(value: unknown): string {
  return createHash("sha256").update(stableStringify(semanticValue(value))).digest("hex");
}

function semanticallyEqual(left: unknown, right: unknown): boolean {
  return semanticFingerprint(left) === semanticFingerprint(right);
}

function rowKey(...parts: readonly string[]): string {
  return JSON.stringify(parts);
}

function emptyMismatches(): Record<ContentMigrationMismatch, number> {
  return Object.fromEntries(mismatchKeys.map((key) => [key, 0])) as Record<
    ContentMigrationMismatch,
    number
  >;
}

function indexRows<T>(
  rows: readonly T[],
  key: (row: T) => string,
): { readonly rows: Map<string, T>; readonly duplicates: number } {
  const indexed = new Map<string, T>();
  let duplicates = 0;
  for (const row of rows) {
    const rowId = key(row);
    if (indexed.has(rowId)) duplicates += 1;
    else indexed.set(rowId, row);
  }
  return { rows: indexed, duplicates };
}

function compareExactRows<T>(
  before: readonly T[],
  after: readonly T[],
  key: (row: T) => string,
  category: ContentMigrationMismatch,
  mismatches: Record<ContentMigrationMismatch, number>,
): void {
  const beforeIndex = indexRows(before, key);
  const afterIndex = indexRows(after, key);
  mismatches[category] += beforeIndex.duplicates + afterIndex.duplicates;
  for (const [id, beforeRow] of beforeIndex.rows) {
    const afterRow = afterIndex.rows.get(id);
    if (!afterRow) {
      mismatches.missingRows += 1;
      mismatches[category] += 1;
    } else if (!semanticallyEqual(beforeRow, afterRow)) {
      mismatches[category] += 1;
    }
  }
  for (const id of afterIndex.rows.keys()) {
    if (!beforeIndex.rows.has(id)) {
      mismatches.unexpectedRows += 1;
      mismatches[category] += 1;
    }
  }
}

function compareSlideField(
  expected: unknown,
  actual: unknown,
  category: ContentMigrationMismatch,
  mismatches: Record<ContentMigrationMismatch, number>,
): void {
  if (!semanticallyEqual(expected, actual)) mismatches[category] += 1;
}

function mediaQuotas(snapshot: ContentMigrationSnapshot) {
  const quotas = new Map<string, MutableQuota>();
  const quotaFor = (ownerId: string) => {
    const existing = quotas.get(ownerId);
    if (existing) return existing;
    const created = { mediaRecords: 0, mediaBytes: 0, reservedBytes: 0 };
    quotas.set(ownerId, created);
    return created;
  };
  for (const media of snapshot.media) {
    if (media.ownerId === null) continue;
    const quota = quotaFor(media.ownerId);
    quota.mediaRecords += 1;
    quota.mediaBytes += media.size;
  }
  for (const operation of snapshot.mediaImports) {
    if (operation.state !== "processing") continue;
    quotaFor(operation.ownerId).reservedBytes += operation.reservedBytes;
  }
  return new Map([...quotas].map(([ownerId, quota]) => [ownerId, {
    ...quota,
    totalBytes: quota.mediaBytes + quota.reservedBytes,
  }]));
}

function compareMediaQuotas(
  before: ContentMigrationSnapshot,
  after: ContentMigrationSnapshot,
  mismatches: Record<ContentMigrationMismatch, number>,
): { readonly before: number; readonly after: number } {
  const beforeQuotas = mediaQuotas(before);
  const afterQuotas = mediaQuotas(after);
  for (const [ownerId, quota] of beforeQuotas) {
    if (!semanticallyEqual(quota, afterQuotas.get(ownerId))) mismatches.mediaQuota += 1;
  }
  for (const ownerId of afterQuotas.keys()) {
    if (!beforeQuotas.has(ownerId)) mismatches.mediaQuota += 1;
  }
  return { before: beforeQuotas.size, after: afterQuotas.size };
}

export function verifyContentMigration(
  before: ContentMigrationSnapshot,
  after: ContentMigrationSnapshot,
): ContentMigrationVerificationReport {
  const mismatches = emptyMismatches();
  const documents = { migrated: 0, current: 0, preserved: 0, nonContent: 0 };
  const expectedSlides: ContentMigrationSlideSnapshot[] = [];
  const migratedData = new Map<string, ContentSlideData>();

  for (const slide of before.slides) {
    if (slide.type !== "content") {
      documents.nonContent += 1;
      expectedSlides.push(slide);
      continue;
    }
    const reading = readContentSlide({
      slideId: slide.id,
      data: slide.data as ContentSlideData,
      imageId: slide.imageId,
    });
    if (reading.status === "ready" && reading.source === "v1") {
      documents.migrated += 1;
      migratedData.set(slide.id, reading.data);
      expectedSlides.push({
        ...slide,
        data: reading.data,
        imageId: null,
        timerSeconds: null,
        version: slide.version + 1,
      });
    } else {
      if (reading.status === "ready" && reading.source === "v2") documents.current += 1;
      else documents.preserved += 1;
      expectedSlides.push(slide);
    }
  }

  const beforeSlideIndex = indexRows(before.slides, (slide) => rowKey(slide.id));
  const afterSlideIndex = indexRows(after.slides, (slide) => rowKey(slide.id));
  const expectedSlideIndex = indexRows(expectedSlides, (slide) => rowKey(slide.id));
  mismatches.slides += beforeSlideIndex.duplicates + afterSlideIndex.duplicates +
    expectedSlideIndex.duplicates;
  for (const [id, expected] of expectedSlideIndex.rows) {
    const actual = afterSlideIndex.rows.get(id);
    if (!actual) {
      mismatches.missingRows += 1;
      mismatches.slides += 1;
      continue;
    }
    compareSlideField(expected.data, actual.data, "slideData", mismatches);
    compareSlideField(expected.version, actual.version, "slideVersion", mismatches);
    compareSlideField(expected.imageId, actual.imageId, "slideImageAlias", mismatches);
    compareSlideField(expected.timerSeconds, actual.timerSeconds, "slideDuration", mismatches);
    compareSlideField(expected.speakerNotes, actual.speakerNotes, "slideNotes", mismatches);
    compareSlideField(expected.position, actual.position, "slidePosition", mismatches);
    compareSlideField(expected.deckId, actual.deckId, "slideDeck", mismatches);
    compareSlideField(expected.type, actual.type, "slideType", mismatches);
  }
  for (const id of afterSlideIndex.rows.keys()) {
    if (!beforeSlideIndex.rows.has(id)) {
      mismatches.unexpectedRows += 1;
      mismatches.slides += 1;
    }
  }

  const beforeReferencesBySlide = new Map<string, ContentMigrationSlideReferenceSnapshot[]>();
  for (const reference of before.slideReferences) {
    const references = beforeReferencesBySlide.get(reference.slideId) ?? [];
    references.push(reference);
    beforeReferencesBySlide.set(reference.slideId, references);
  }
  const expectedReferences: ContentMigrationSlideReferenceSnapshot[] = [];
  for (const slide of before.slides) {
    const existing = beforeReferencesBySlide.get(slide.id) ?? [];
    const normalized = migratedData.get(slide.id);
    if (!normalized) {
      expectedReferences.push(...existing);
      continue;
    }
    mismatches.slideRelations += existing.length;
    expectedReferences.push(...slideMediaReferences(normalized).map((reference) => ({
      slideId: slide.id,
      elementId: reference.elementId,
      mediaId: reference.mediaId,
    })));
  }

  compareExactRows(before.decks, after.decks, (row) => rowKey(row.id), "decks", mismatches);
  compareExactRows(
    expectedReferences,
    after.slideReferences,
    (row) => rowKey(row.slideId, row.elementId),
    "slideRelations",
    mismatches,
  );
  compareExactRows(before.media, after.media, (row) => rowKey(row.id), "media", mismatches);
  compareExactRows(
    before.mediaImports,
    after.mediaImports,
    (row) => rowKey(row.ownerId, row.key),
    "mediaImports",
    mismatches,
  );
  compareExactRows(before.sessions, after.sessions, (row) => rowKey(row.id), "sessions", mismatches);
  compareExactRows(
    before.frozenSlides,
    after.frozenSlides,
    (row) => rowKey(row.sessionId, row.id),
    "frozenSlides",
    mismatches,
  );
  compareExactRows(
    before.frozenReferences,
    after.frozenReferences,
    (row) => rowKey(row.sessionId, row.slideId, row.elementId),
    "frozenRelations",
    mismatches,
  );
  const mediaQuotaOwners = compareMediaQuotas(before, after, mismatches);
  const mismatchCount = Object.values(mismatches).reduce((total, count) => total + count, 0);

  return {
    mode: "verify",
    decision: mismatchCount === 0 ? "GO" : "NO-GO",
    writeAuthorized: false,
    counts: {
      documents,
      rows: {
        decks: { before: before.decks.length, after: after.decks.length },
        slides: { before: before.slides.length, after: after.slides.length },
        media: { before: before.media.length, after: after.media.length },
        mediaImports: { before: before.mediaImports.length, after: after.mediaImports.length },
        sessions: { before: before.sessions.length, after: after.sessions.length },
        frozenSlides: { before: before.frozenSlides.length, after: after.frozenSlides.length },
        slideReferences: {
          before: before.slideReferences.length,
          after: after.slideReferences.length,
        },
        frozenReferences: {
          before: before.frozenReferences.length,
          after: after.frozenReferences.length,
        },
      },
      mediaQuotaOwners,
    },
    mismatches,
  };
}

export async function captureContentMigrationSnapshot(
  tx: Prisma.TransactionClient,
  ownerId: string,
): Promise<ContentMigrationSnapshot> {
  const decks = await tx.deck.findMany({ where: { ownerId }, orderBy: { id: "asc" } });
  const slides = await tx.slide.findMany({
    where: { deck: { ownerId } },
    orderBy: { id: "asc" },
  });
  const media = await tx.media.findMany({
    where: { OR: [{ ownerId }, { ownerDeck: { ownerId } }] },
    orderBy: { id: "asc" },
  });
  const mediaImports = await tx.mediaImportOperation.findMany({
    where: { ownerId },
    orderBy: [{ ownerId: "asc" }, { key: "asc" }],
  });
  const sessions = await tx.gameSession.findMany({
    where: { hostId: ownerId },
    orderBy: { id: "asc" },
  });
  const frozenSlides = await tx.sessionSlide.findMany({
    where: { session: { hostId: ownerId } },
    orderBy: [{ sessionId: "asc" }, { id: "asc" }],
  });
  const slideReferences = await tx.slideMediaReference.findMany({
    where: { slide: { deck: { ownerId } } },
    orderBy: [{ slideId: "asc" }, { elementId: "asc" }],
  });
  const frozenReferences = await tx.sessionSlideMediaReference.findMany({
    where: { sessionSlide: { session: { hostId: ownerId } } },
    orderBy: [{ sessionId: "asc" }, { slideId: "asc" }, { elementId: "asc" }],
  });
  return {
    decks,
    slides,
    media,
    mediaImports,
    sessions,
    frozenSlides,
    slideReferences,
    frozenReferences,
  };
}
