import type { Prisma } from "@prisma/client";
import {
  contentGraphic,
  currentGraphicDocument,
  parseSlideData,
  type SlideData,
} from "@slide-solution/shared";

export interface SlideMediaReferenceValue {
  readonly elementId: string;
  readonly mediaId: string;
}

export function slideMediaReferences(data: SlideData): SlideMediaReferenceValue[] {
  if (data.type !== "content" || data.graphic === undefined) return [];
  const graphic = currentGraphicDocument(data.graphic);
  if (graphic?.schemaVersion !== 2) return [];
  return contentGraphic.graphicMediaReferences(graphic).map((reference) => ({
    elementId: reference.elementId,
    mediaId: reference.assetId,
  }));
}

export function slideMediaAssetIds(data: SlideData, imageId: string | null): string[] {
  return [...new Set([
    ...(imageId ? [imageId] : []),
    ...slideMediaReferences(data).map((reference) => reference.mediaId),
  ])];
}

export function sameSlideMediaReferences(
  left: readonly SlideMediaReferenceValue[],
  right: readonly SlideMediaReferenceValue[],
): boolean {
  if (left.length !== right.length) return false;
  const keys = (references: readonly SlideMediaReferenceValue[]) => new Set(
    references.map((reference) => `${reference.elementId}\0${reference.mediaId}`),
  );
  const leftKeys = keys(left);
  const rightKeys = keys(right);
  return leftKeys.size === left.length && rightKeys.size === right.length &&
    [...leftKeys].every((key) => rightKeys.has(key));
}

export async function readSlideMediaReferences(
  tx: Prisma.TransactionClient,
  slideIds: readonly string[],
): Promise<Map<string, SlideMediaReferenceValue[]>> {
  const result = new Map<string, SlideMediaReferenceValue[]>();
  if (slideIds.length === 0) return result;
  const rows = await tx.slideMediaReference.findMany({
    where: { slideId: { in: [...slideIds] } },
    select: { slideId: true, elementId: true, mediaId: true },
    orderBy: [{ slideId: "asc" }, { elementId: "asc" }],
  });
  for (const row of rows) {
    const references = result.get(row.slideId) ?? [];
    references.push({ elementId: row.elementId, mediaId: row.mediaId });
    result.set(row.slideId, references);
  }
  return result;
}

export async function readSessionSlideMediaReferences(
  tx: Prisma.TransactionClient,
  sessionId: string,
): Promise<Map<string, SlideMediaReferenceValue[]>> {
  const result = new Map<string, SlideMediaReferenceValue[]>();
  const rows = await tx.sessionSlideMediaReference.findMany({
    where: { sessionId },
    select: { slideId: true, elementId: true, mediaId: true },
    orderBy: [{ slideId: "asc" }, { elementId: "asc" }],
  });
  for (const row of rows) {
    const references = result.get(row.slideId) ?? [];
    references.push({ elementId: row.elementId, mediaId: row.mediaId });
    result.set(row.slideId, references);
  }
  return result;
}

export async function syncSlideMediaReferences(
  tx: Prisma.TransactionClient,
  slideId: string,
  data: SlideData,
): Promise<void> {
  const expected = slideMediaReferences(data);
  const existing = await tx.slideMediaReference.findMany({
    where: { slideId },
    select: { elementId: true, mediaId: true },
  });
  const existingByElement = new Map(existing.map((row) => [row.elementId, row.mediaId]));
  const expectedByElement = new Map(expected.map((row) => [row.elementId, row.mediaId]));
  const removed = existing.flatMap((row) =>
    expectedByElement.get(row.elementId) === row.mediaId ? [] : [row.elementId]);
  if (removed.length > 0) {
    await tx.slideMediaReference.deleteMany({
      where: { slideId, elementId: { in: removed } },
    });
  }
  const changed = expected.filter((row) => existingByElement.get(row.elementId) !== row.mediaId);
  if (changed.length > 0) {
    await tx.slideMediaReference.createMany({
      data: changed.map((row) => ({ slideId, ...row })),
    });
  }
}

export interface GraphicMediaConcordanceReport {
  readonly invalidDocuments: number;
  readonly slideMissingReferences: number;
  readonly slideExcessReferences: number;
  readonly sessionMissingReferences: number;
  readonly sessionExcessReferences: number;
  readonly orphanedMediaReferences: number;
  readonly ownershipMismatches: number;
}

interface OwnedReferenceRow extends SlideMediaReferenceValue {
  readonly ownerId: string;
}

interface ReportReference extends SlideMediaReferenceValue {
  readonly key: string;
}

function referenceDifference(
  expected: readonly SlideMediaReferenceValue[],
  actual: readonly SlideMediaReferenceValue[],
): { missing: number; excess: number } {
  const expectedByElement = new Map(expected.map((row) => [row.elementId, row.mediaId]));
  const actualByElement = new Map(actual.map((row) => [row.elementId, row.mediaId]));
  return {
    missing: expected.filter((row) => actualByElement.get(row.elementId) !== row.mediaId).length,
    excess: actual.filter((row) => expectedByElement.get(row.elementId) !== row.mediaId).length,
  };
}

export async function inspectGraphicMediaConcordance(
  tx: Prisma.TransactionClient,
): Promise<GraphicMediaConcordanceReport> {
  const slides = await tx.slide.findMany({
    select: { id: true, data: true, deck: { select: { ownerId: true } } },
  });
  const sessionSlides = await tx.sessionSlide.findMany({
    select: { sessionId: true, id: true, data: true, session: { select: { hostId: true } } },
  });
  const slideReferenceRows = await tx.slideMediaReference.findMany({
    select: { slideId: true, elementId: true, mediaId: true },
  });
  const sessionReferenceRows = await tx.sessionSlideMediaReference.findMany({
    select: { sessionId: true, slideId: true, elementId: true, mediaId: true },
  });
  const mediaRows = await tx.media.findMany({ select: { id: true, ownerId: true } });
  const mediaOwners = new Map(mediaRows.map((row) => [row.id, row.ownerId]));
  const report = {
    invalidDocuments: 0,
    slideMissingReferences: 0,
    slideExcessReferences: 0,
    sessionMissingReferences: 0,
    sessionExcessReferences: 0,
    orphanedMediaReferences: 0,
    ownershipMismatches: 0,
  };
  const ownedReferences: OwnedReferenceRow[] = [];
  const compare = (
    rows: readonly { readonly key: string; readonly data: unknown }[],
    references: readonly ReportReference[],
    kind: "slide" | "session",
  ) => {
    const byKey = new Map<string, SlideMediaReferenceValue[]>();
    for (const reference of references) {
      const values = byKey.get(reference.key) ?? [];
      values.push(reference);
      byKey.set(reference.key, values);
    }
    for (const row of rows) {
      let data: SlideData;
      try {
        data = parseSlideData(row.data);
      } catch {
        report.invalidDocuments += 1;
        continue;
      }
      const difference = referenceDifference(slideMediaReferences(data), byKey.get(row.key) ?? []);
      if (kind === "slide") {
        report.slideMissingReferences += difference.missing;
        report.slideExcessReferences += difference.excess;
      } else {
        report.sessionMissingReferences += difference.missing;
        report.sessionExcessReferences += difference.excess;
      }
    }
  };
  compare(
    slides.map((row) => ({ key: row.id, data: row.data })),
    slideReferenceRows.map((row) => ({ ...row, key: row.slideId })),
    "slide",
  );
  compare(
    sessionSlides.map((row) => ({
      key: `${row.sessionId}\0${row.id}`,
      data: row.data,
    })),
    sessionReferenceRows.map((row) => ({
      ...row,
      key: `${row.sessionId}\0${row.slideId}`,
    })),
    "session",
  );
  const slidesById = new Map(slides.map((row) => [row.id, row]));
  for (const row of slideReferenceRows) {
    const slide = slidesById.get(row.slideId);
    if (slide) ownedReferences.push({ ...row, ownerId: slide.deck.ownerId });
  }
  const sessionSlidesByKey = new Map(sessionSlides.map((row) => [
    `${row.sessionId}\0${row.id}`,
    row,
  ]));
  for (const row of sessionReferenceRows) {
    const slide = sessionSlidesByKey.get(`${row.sessionId}\0${row.slideId}`);
    if (slide) ownedReferences.push({ ...row, ownerId: slide.session.hostId });
  }
  for (const reference of ownedReferences) {
    const ownerId = mediaOwners.get(reference.mediaId);
    if (ownerId === undefined) report.orphanedMediaReferences += 1;
    else if (ownerId !== reference.ownerId) report.ownershipMismatches += 1;
  }
  return report;
}
