import type { Prisma } from "@prisma/client";
import {
  contentGraphic,
  currentGraphicDocument,
  readContentSlide,
  type ContentReadingSource,
  type ContentSlideData,
} from "@slide-solution/shared";
import {
  inspectGraphicMediaConcordance,
  sameSlideMediaReferences,
  type GraphicMediaConcordanceReport,
  type SlideMediaReferenceValue,
} from "./graphic-media";
import {
  MediaServiceError,
  toMediaDescriptor,
  type MediaRecord,
} from "./media/lifecycle";

export interface ContentMigrationInventorySlide {
  readonly id: string;
  readonly deckId: string;
  readonly ownerId: string;
  readonly data: unknown;
  readonly imageId: string | null;
}

export interface ContentMigrationReferenceRow extends SlideMediaReferenceValue {
  readonly slideId: string;
}

export interface ContentMigrationInventoryInput {
  readonly slides: readonly ContentMigrationInventorySlide[];
  readonly references: readonly ContentMigrationReferenceRow[];
  readonly media: readonly MediaRecord[];
  readonly totalSlides: number;
  readonly frozenSessionMediaReferences: number;
  readonly concordance: GraphicMediaConcordanceReport;
}

export interface ContentMigrationIssue {
  readonly slideId: string;
  readonly deckId: string;
  readonly format: ContentReadingSource;
  readonly reason: string;
}

export interface ContentMigrationInventoryReport {
  readonly mode: "dry-run";
  readonly decision: "GO" | "NO-GO";
  readonly writeAuthorized: false;
  readonly counts: {
    readonly totalSlides: number;
    readonly contentSlides: number;
    readonly nonContentSlides: number;
    readonly formats: Record<ContentReadingSource, number>;
    readonly currentDocuments: number;
    readonly convertibleDocuments: number;
    readonly reviewDocuments: number;
    readonly exceptionDocuments: number;
    readonly conflictDocuments: number;
    readonly mediaReferences: {
      readonly contentSingularAliases: number;
      readonly readableElementReferences: number;
      readonly storedSlideReferences: number;
      readonly frozenSessionReferences: number;
    };
  };
  readonly concordance: GraphicMediaConcordanceReport;
  readonly exceptions: readonly ContentMigrationIssue[];
  readonly conflicts: readonly ContentMigrationIssue[];
}

function sourceGraphic(data: unknown) {
  if (typeof data !== "object" || data === null || !("graphic" in data)) return null;
  return currentGraphicDocument(data.graphic);
}

function concordanceConflictCount(report: GraphicMediaConcordanceReport): number {
  return report.invalidDocuments +
    report.slideMissingReferences +
    report.slideExcessReferences +
    report.sessionMissingReferences +
    report.sessionExcessReferences +
    report.orphanedMediaReferences +
    report.ownershipMismatches;
}

export function buildContentMigrationInventory(
  input: ContentMigrationInventoryInput,
): ContentMigrationInventoryReport {
  const formats: Record<ContentReadingSource, number> = {
    classic: 0,
    v1: 0,
    v2: 0,
    future: 0,
    unknown: 0,
  };
  const referencesBySlide = new Map<string, SlideMediaReferenceValue[]>();
  for (const reference of input.references) {
    const rows = referencesBySlide.get(reference.slideId) ?? [];
    rows.push({ elementId: reference.elementId, mediaId: reference.mediaId });
    referencesBySlide.set(reference.slideId, rows);
  }
  const mediaById = new Map(input.media.map((record) => [record.id, record]));
  const exceptions: ContentMigrationIssue[] = [];
  const conflicts: ContentMigrationIssue[] = [];
  const exceptionKeys = new Set<string>();
  const conflictKeys = new Set<string>();
  let currentDocuments = 0;
  let convertibleDocuments = 0;
  let reviewDocuments = 0;
  let contentSingularAliases = 0;
  let readableElementReferences = 0;

  for (const slide of input.slides) {
    const reading = readContentSlide({
      slideId: slide.id,
      data: slide.data as ContentSlideData,
      imageId: slide.imageId,
    });
    const format = reading.source;
    formats[format] += 1;
    const localExceptions = new Set<string>();
    const localConflicts = new Set<string>();
    const addException = (reason: string) => {
      localExceptions.add(reason);
      const key = `${slide.id}\0${reason}`;
      if (exceptionKeys.has(key)) return;
      exceptionKeys.add(key);
      exceptions.push({ slideId: slide.id, deckId: slide.deckId, format, reason });
    };
    const addConflict = (reason: string) => {
      localConflicts.add(reason);
      const key = `${slide.id}\0${reason}`;
      if (conflictKeys.has(key)) return;
      conflictKeys.add(key);
      conflicts.push({ slideId: slide.id, deckId: slide.deckId, format, reason });
    };

    if (reading.status === "review") {
      reviewDocuments += 1;
      addException(reading.reason);
    } else if (reading.status === "blocked") {
      addException(reading.reason);
    } else if (reading.source === "v2") {
      currentDocuments += 1;
    }

    const graphic = reading.status === "ready" ? reading.graphic : sourceGraphic(slide.data);
    const expectedReferences = graphic
      ? contentGraphic.graphicMediaReferences(graphic).map((reference) => ({
          elementId: reference.elementId,
          mediaId: reference.assetId,
        }))
      : [];
    readableElementReferences += expectedReferences.length;
    const actualReferences = referencesBySlide.get(slide.id) ?? [];
    if (reading.status === "ready" && reading.source === "v2") {
      if (!sameSlideMediaReferences(expectedReferences, actualReferences)) {
        addConflict("reference-mismatch");
      }
    } else if (actualReferences.length > 0) {
      addConflict("unexpected-references");
    }

    if (slide.imageId !== null) contentSingularAliases += 1;
    const assetIds = new Set([
      ...(slide.imageId === null ? [] : [slide.imageId]),
      ...expectedReferences.map((reference) => reference.mediaId),
      ...actualReferences.map((reference) => reference.mediaId),
    ]);
    for (const assetId of assetIds) {
      const record = mediaById.get(assetId);
      if (!record) {
        addException("media-missing");
        continue;
      }
      if (record.ownerId !== slide.ownerId) {
        addConflict("media-owner-mismatch");
        continue;
      }
      try {
        toMediaDescriptor(record);
      } catch (error) {
        addException(
          error instanceof MediaServiceError && error.code === "MEDIA_NOT_READY"
            ? "media-not-ready"
            : "media-incomplete",
        );
      }
    }

    if (
      reading.status === "ready" &&
      reading.source === "v1" &&
      localExceptions.size === 0 &&
      localConflicts.size === 0
    ) {
      convertibleDocuments += 1;
    }
  }

  exceptions.sort((left, right) =>
    left.slideId.localeCompare(right.slideId) || left.reason.localeCompare(right.reason));
  conflicts.sort((left, right) =>
    left.slideId.localeCompare(right.slideId) || left.reason.localeCompare(right.reason));
  const healthy = exceptions.length === 0 && conflicts.length === 0 &&
    concordanceConflictCount(input.concordance) === 0;
  return {
    mode: "dry-run",
    decision: healthy ? "GO" : "NO-GO",
    writeAuthorized: false,
    counts: {
      totalSlides: input.totalSlides,
      contentSlides: input.slides.length,
      nonContentSlides: input.totalSlides - input.slides.length,
      formats,
      currentDocuments,
      convertibleDocuments,
      reviewDocuments,
      exceptionDocuments: new Set(exceptions.map((issue) => issue.slideId)).size,
      conflictDocuments: new Set(conflicts.map((issue) => issue.slideId)).size,
      mediaReferences: {
        contentSingularAliases,
        readableElementReferences,
        storedSlideReferences: input.references.length,
        frozenSessionReferences: input.frozenSessionMediaReferences,
      },
    },
    concordance: input.concordance,
    exceptions,
    conflicts,
  };
}

export async function listContentMigrationInventory(
  tx: Prisma.TransactionClient,
): Promise<ContentMigrationInventoryReport> {
  const slides = await tx.slide.findMany({
    where: { type: "content" },
    select: {
      id: true,
      deckId: true,
      data: true,
      imageId: true,
      deck: { select: { ownerId: true } },
    },
    orderBy: { id: "asc" },
  });
  const totalSlides = await tx.slide.count();
  const references = await tx.slideMediaReference.findMany({
    select: { slideId: true, elementId: true, mediaId: true },
    orderBy: [{ slideId: "asc" }, { elementId: "asc" }],
  });
  const media = await tx.media.findMany({
    select: {
      id: true,
      ownerId: true,
      storageKey: true,
      width: true,
      height: true,
      mime: true,
      size: true,
      state: true,
    },
    orderBy: { id: "asc" },
  });
  const frozenElementReferences = await tx.sessionSlideMediaReference.count();
  const frozenImageAliases = await tx.sessionSlide.count({ where: { imageId: { not: null } } });
  const frozenMediaAliases = await tx.sessionSlide.count({ where: { mediaId: { not: null } } });
  const concordance = await inspectGraphicMediaConcordance(tx);
  return buildContentMigrationInventory({
    slides: slides.map((slide) => ({
      id: slide.id,
      deckId: slide.deckId,
      ownerId: slide.deck.ownerId,
      data: slide.data,
      imageId: slide.imageId,
    })),
    references,
    media,
    totalSlides,
    frozenSessionMediaReferences: frozenElementReferences + frozenImageAliases + frozenMediaAliases,
    concordance,
  });
}
