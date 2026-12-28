import type { Prisma } from "@prisma/client";
import {
  contentDataFromGraphic,
  contentGraphic,
  type ContentSlideData,
} from "@slide-solution/shared";
import { describe, expect, it, vi } from "vitest";
import type { GraphicMediaConcordanceReport } from "./graphic-media";
import type { MediaRecord } from "./media/lifecycle";
import {
  buildContentMigrationInventory,
  listContentMigrationInventory,
  type ContentMigrationInventoryInput,
  type ContentMigrationInventorySlide,
} from "./content-migration-inventory";

const emptyConcordance: GraphicMediaConcordanceReport = {
  invalidDocuments: 0,
  slideMissingReferences: 0,
  slideExcessReferences: 0,
  sessionMissingReferences: 0,
  sessionExcessReferences: 0,
  orphanedMediaReferences: 0,
  ownershipMismatches: 0,
};

function titleV1(): ContentSlideData {
  return contentDataFromGraphic(contentGraphic.createGraphicPreset("title", {
    labels: { title: "Private V1 title", subtitle: "Private V1 body" },
    createId: (role) => role,
  }));
}

function titleV2(): ContentSlideData {
  const source = contentGraphic.createGraphicPreset("title", {
    labels: { title: "Private V2 title", subtitle: "Private V2 body" },
    createId: (role) => role,
  });
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(source));
}

function mediaV1(assetId = "media-private"): ContentSlideData {
  const preset = contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "Private title", text: "Private body", imageAlt: "Private alt" },
    createId: (role) => role,
  });
  const image = preset.elements.image;
  if (image?.kind !== "image") throw new Error("Missing image fixture");
  return contentDataFromGraphic(contentGraphic.validateGraphic({
    ...preset,
    elements: { ...preset.elements, image: { ...image, assetId } },
  }));
}

function mediaV2(assetId = "media-private"): ContentSlideData {
  const source = contentGraphic.createGraphicPreset("text-image", {
    labels: { title: "Private title", text: "Private body", imageAlt: "Private alt" },
    createId: (role) => role,
  });
  const image = source.elements.image;
  if (image?.kind !== "image") throw new Error("Missing image fixture");
  const v1 = contentGraphic.validateGraphic({
    ...source,
    elements: { ...source.elements, image: { ...image, assetId } },
  });
  return contentDataFromGraphic(contentGraphic.convertGraphicV1ToV2(v1));
}

function slide(
  id: string,
  data: unknown,
  imageId: string | null = null,
  ownerId = "owner-private",
): ContentMigrationInventorySlide {
  return { id, deckId: `deck-${id}`, ownerId, data, imageId };
}

function media(
  id: string,
  overrides: Partial<MediaRecord> = {},
): MediaRecord {
  return {
    id,
    ownerId: "owner-private",
    storageKey: `/private/storage/${id}`,
    width: 640,
    height: 480,
    mime: "image/png",
    size: 1234,
    state: "ready",
    ...overrides,
  };
}

function inventory(
  slides: readonly ContentMigrationInventorySlide[],
  overrides: Partial<ContentMigrationInventoryInput> = {},
) {
  return buildContentMigrationInventory({
    slides,
    references: [],
    media: [],
    totalSlides: slides.length,
    frozenSessionMediaReferences: 0,
    concordance: emptyConcordance,
    ...overrides,
  });
}

describe("content migration inventory", () => {
  it("counts current and convertible documents without mutating or exposing source values", () => {
    const input: ContentMigrationInventoryInput = {
      slides: [slide("slide-v1", titleV1()), slide("slide-v2", titleV2())],
      references: [],
      media: [media("media-unused")],
      totalSlides: 3,
      frozenSessionMediaReferences: 0,
      concordance: emptyConcordance,
    };
    const original = structuredClone(input);
    const report = buildContentMigrationInventory(input);
    expect(report).toMatchObject({
      mode: "dry-run",
      decision: "GO",
      writeAuthorized: false,
      counts: {
        totalSlides: 3,
        contentSlides: 2,
        nonContentSlides: 1,
        formats: { classic: 0, v1: 1, v2: 1, future: 0, unknown: 0 },
        currentDocuments: 1,
        convertibleDocuments: 1,
        reviewDocuments: 0,
        exceptionDocuments: 0,
        conflictDocuments: 0,
      },
    });
    expect(input).toEqual(original);
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("Private");
    expect(serialized).not.toContain("media-unused");
    expect(serialized).not.toContain("/private/storage");
    expect(serialized).not.toContain("storageKey");
  });

  it("keeps classic, future and malformed documents as explicit NO-GO exceptions", () => {
    const classic: ContentSlideData = {
      type: "content",
      title: "Private classic title",
      body: "Private classic body",
    };
    const current = titleV2();
    const future = {
      ...current,
      graphic: { schemaVersion: 3, future: { nested: true } },
    };
    const malformed = {
      ...current,
      graphic: { ...current.graphic, readingOrder: [] },
    };
    const report = inventory([
      slide("slide-classic", classic),
      slide("slide-classic-image", classic, "media-classic"),
      slide("slide-future", future),
      slide("slide-malformed", malformed),
    ], { media: [media("media-classic")] });
    expect(report.decision).toBe("NO-GO");
    expect(report.counts).toMatchObject({
      formats: { classic: 2, v1: 0, v2: 1, future: 1, unknown: 0 },
      currentDocuments: 0,
      convertibleDocuments: 0,
      reviewDocuments: 2,
      exceptionDocuments: 4,
      conflictDocuments: 0,
    });
    expect(report.exceptions.map((issue) => issue.reason).sort()).toEqual([
      "image-layout",
      "invalid",
      "surface-layout",
      "unsupported",
    ]);
    expect(JSON.stringify(report)).not.toContain("Private classic");
  });

  it("keeps derived-field V1 changes in review instead of counting them as convertible", () => {
    const preset = contentGraphic.createGraphicPreset("title", {
      labels: { title: "Title", subtitle: "Subtitle" },
      createId: (role) => role,
    });
    const template = preset.elements.title;
    if (template?.kind !== "text") throw new Error("Missing title fixture");
    const graphic = contentGraphic.validateGraphic({
      ...preset,
      elements: {
        ...preset.elements,
        extra: {
          ...template,
          id: "extra",
          role: "quote",
          paragraphs: [{ segments: [{ text: "Additional", bold: false, italic: false }] }],
        },
      },
      elementOrder: [...preset.elementOrder, "extra"],
    });
    const report = inventory([slide("slide-derived", contentDataFromGraphic(graphic))]);
    expect(report.decision).toBe("NO-GO");
    expect(report.counts).toMatchObject({
      formats: { v1: 1 },
      convertibleDocuments: 0,
      reviewDocuments: 1,
      exceptionDocuments: 1,
    });
    expect(report.exceptions).toEqual([
      {
        slideId: "slide-derived",
        deckId: "deck-slide-derived",
        format: "v1",
        reason: "derived-fields",
      },
    ]);
  });

  it("counts a ready V1 media transition only with owned complete metadata", () => {
    const report = inventory(
      [slide("slide-media", mediaV1(), "media-private")],
      { media: [media("media-private")] },
    );
    expect(report.decision).toBe("GO");
    expect(report.counts).toMatchObject({
      convertibleDocuments: 1,
      exceptionDocuments: 0,
      conflictDocuments: 0,
      mediaReferences: {
        contentSingularAliases: 1,
        readableElementReferences: 1,
        storedSlideReferences: 0,
      },
    });
    expect(JSON.stringify(report)).not.toContain("media-private");
    expect(JSON.stringify(report)).not.toContain("/private/storage");
  });

  it.each([
    {
      name: "missing media",
      records: [],
      references: [],
      reason: "media-missing",
      conflict: false,
    },
    {
      name: "another owner's media",
      records: [media("media-private", { ownerId: "owner-other" })],
      references: [],
      reason: "media-owner-mismatch",
      conflict: true,
    },
    {
      name: "incomplete media",
      records: [media("media-private", { storageKey: null })],
      references: [],
      reason: "media-incomplete",
      conflict: false,
    },
    {
      name: "pending media",
      records: [media("media-private", { state: "processing" })],
      references: [],
      reason: "media-not-ready",
      conflict: false,
    },
    {
      name: "premature V1 relations",
      records: [media("media-private")],
      references: [{ slideId: "slide-media", elementId: "image", mediaId: "media-private" }],
      reason: "unexpected-references",
      conflict: true,
    },
  ])("refuses convertible status for $name", ({ records, references, reason, conflict }) => {
    const report = inventory(
      [slide("slide-media", mediaV1(), "media-private")],
      { media: records, references },
    );
    expect(report.decision).toBe("NO-GO");
    expect(report.counts.convertibleDocuments).toBe(0);
    expect(report.counts.conflictDocuments).toBe(conflict ? 1 : 0);
    const issues = conflict ? report.conflicts : report.exceptions;
    expect(issues.map((issue) => issue.reason)).toContain(reason);
  });

  it("requires exact V2 relations and includes frozen concordance in the decision", () => {
    const data = mediaV2();
    const references = [{ slideId: "slide-v2", elementId: "image", mediaId: "media-private" }];
    const healthy = inventory(
      [slide("slide-v2", data)],
      {
        references,
        media: [media("media-private")],
        frozenSessionMediaReferences: 4,
      },
    );
    expect(healthy.decision).toBe("GO");
    expect(healthy.counts).toMatchObject({
      currentDocuments: 1,
      convertibleDocuments: 0,
      mediaReferences: {
        readableElementReferences: 1,
        storedSlideReferences: 1,
        frozenSessionReferences: 4,
      },
    });

    const reference = references[0];
    if (!reference) throw new Error("Missing reference fixture");
    const mismatched = inventory(
      [slide("slide-v2", data)],
      {
        references: [{ ...reference, mediaId: "media-other" }],
        media: [media("media-private"), media("media-other")],
      },
    );
    expect(mismatched.decision).toBe("NO-GO");
    expect(mismatched.conflicts.map((issue) => issue.reason)).toContain("reference-mismatch");

    const frozenConflict = inventory(
      [slide("slide-v2", data)],
      {
        references,
        media: [media("media-private")],
        concordance: { ...emptyConcordance, sessionMissingReferences: 1 },
      },
    );
    expect(frozenConflict.decision).toBe("NO-GO");
    expect(frozenConflict.exceptions).toEqual([]);
    expect(frozenConflict.conflicts).toEqual([]);
  });

  it("reads an empty synthetic store without exposing any write method", async () => {
    const tx = {
      slide: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      slideMediaReference: { findMany: vi.fn().mockResolvedValue([]) },
      media: { findMany: vi.fn().mockResolvedValue([]) },
      sessionSlide: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      sessionSlideMediaReference: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
    } as unknown as Prisma.TransactionClient;
    const report = await listContentMigrationInventory(tx);
    expect(report.decision).toBe("GO");
    expect(report.counts.totalSlides).toBe(0);
    expect(report.counts.contentSlides).toBe(0);
    expect(report.writeAuthorized).toBe(false);
    expect(Object.keys(tx)).toEqual([
      "slide",
      "slideMediaReference",
      "media",
      "sessionSlide",
      "sessionSlideMediaReference",
    ]);
  });
});
