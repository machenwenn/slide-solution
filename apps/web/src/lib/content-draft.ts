import {
  readContentSlide,
  type ContentReadingReviewReason,
  type ContentSlideData,
  type SlideData,
} from "@slide-solution/shared";

export interface ContentDraftReview {
  readonly reason: ContentReadingReviewReason;
  readonly normalizationBlocked: boolean;
  readonly sourceData: ContentSlideData;
  readonly sourceImageId: string | null;
  readonly candidateData?: ContentSlideData;
  readonly candidateImageId?: string | null;
}

export interface ContentDraftProjection {
  readonly data: SlideData;
  readonly imageId: string | null;
  readonly review?: ContentDraftReview;
  readonly sourceMediaWritesRequired?: boolean;
}

export function projectContentDraft(
  slideId: string,
  data: SlideData,
  imageId: string | null,
): ContentDraftProjection {
  if (data.type !== "content") return { data, imageId };
  const reading = readContentSlide({ slideId, data, imageId });
  if (reading.status === "ready") {
    return {
      data: reading.data,
      imageId: reading.imageId,
      sourceMediaWritesRequired: reading.source === "v1" ? true : undefined,
    };
  }
  if (reading.status === "review") {
    return {
      data: reading.data,
      imageId: reading.imageId,
      review: {
        reason: reading.reason,
        normalizationBlocked: reading.candidate !== null,
        sourceData: reading.data,
        sourceImageId: reading.imageId,
        candidateData: reading.candidate?.data,
        candidateImageId: reading.candidate?.imageId,
      },
    };
  }
  return { data: reading.data, imageId: reading.imageId };
}

export function structuralContentSource(draft: {
  readonly lastValidData: SlideData;
  readonly imageId: string | null;
  readonly contentReview?: ContentDraftReview;
}): { readonly data: SlideData; readonly imageId: string | null } {
  return {
    data: draft.contentReview?.sourceData ?? draft.lastValidData,
    imageId: draft.contentReview ? draft.contentReview.sourceImageId : draft.imageId,
  };
}

export interface ContentDraftServerSlide {
  readonly id: string;
  readonly data: unknown;
  readonly timerSeconds: number | null;
  readonly speakerNotes: string | null;
  readonly version: number;
  readonly imageId?: string | null;
}

export function toContentDraftInput(slide: ContentDraftServerSlide) {
  const projection = projectContentDraft(slide.id, slide.data as SlideData, slide.imageId ?? null);
  return {
    id: slide.id,
    data: projection.data,
    timerSeconds: slide.timerSeconds,
    speakerNotes: slide.speakerNotes,
    version: slide.version,
    imageId: projection.imageId,
    contentReview: projection.review,
    sourceMediaWritesRequired: projection.sourceMediaWritesRequired,
  };
}

export function contentReviewMessageKey(reason: ContentReadingReviewReason) {
  if (reason === "surface-layout") return "editor.content_review_surface_layout" as const;
  if (reason === "image-layout") return "editor.content_review_image_layout" as const;
  if (reason === "conversion-failed") return "editor.content_review_conversion_failed" as const;
  return "editor.content_review_derived_fields" as const;
}
