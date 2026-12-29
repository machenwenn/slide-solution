"use client";

import React, { useState } from "react";
import { Button } from "@slide-solution/ui";
import type {
  MediaPickerFormatters,
  MediaPickerImage,
  MediaPickerTexts,
} from "./types";

interface MediaLibraryGridProps extends MediaPickerFormatters {
  readonly images: readonly MediaPickerImage[];
  readonly texts: MediaPickerTexts;
  readonly currentAssetId: string | null;
  readonly selectedAssetId: string | null;
  readonly disabled: boolean;
  readonly onSelect: (image: MediaPickerImage) => void;
}

function MediaLibraryCard({
  image,
  texts,
  current,
  selected,
  disabled,
  getImageLabel,
  getThumbnailUrl,
  onSelect,
}: {
  readonly image: MediaPickerImage;
  readonly texts: MediaPickerTexts;
  readonly current: boolean;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly getImageLabel: MediaPickerFormatters["getImageLabel"];
  readonly getThumbnailUrl: MediaPickerFormatters["getThumbnailUrl"];
  readonly onSelect: (image: MediaPickerImage) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const label = getImageLabel(image);
  return (
    <div className="relative min-w-0" data-library-image={image.assetId}>
      <button
        type="button"
        aria-label={current ? `${label} — ${texts.currentImage}` : label}
        aria-current={current ? "true" : undefined}
        aria-pressed={selected}
        disabled={disabled}
        className={`group relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-control border bg-surface-muted p-1 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60 ${selected ? "border-2 border-primary" : current ? "border-2 border-line-strong" : "border-line-strong hover:border-primary"}`}
        onClick={() => onSelect(image)}
      >
        {failed ? (
          <span className="p-2 text-center text-xs text-ink-muted">{texts.imageUnavailable}</span>
        ) : (
          <img
            key={attempt}
            src={getThumbnailUrl(image, attempt)}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className="h-full w-full object-contain [content-visibility:auto]"
            onError={() => setFailed(true)}
          />
        )}
        {image.mime === "image/gif" && !failed && (
          <span className="absolute bottom-2 left-2 rounded bg-surface/90 px-1.5 py-0.5 text-xs font-semibold text-ink">
            {texts.gifBadge}
          </span>
        )}
        {selected && (
          <span className="absolute right-2 top-2 rounded-full bg-primary p-1 text-white">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M5 12l4 4L19 6" />
            </svg>
          </span>
        )}
      </button>
      {failed && (
        <Button
          type="button"
          variant="secondary"
          size="md"
          className="absolute inset-x-2 bottom-2 z-10"
          onClick={() => {
            setFailed(false);
            setAttempt((value) => value + 1);
          }}
        >
          {texts.retryImage}
        </Button>
      )}
    </div>
  );
}

export function MediaLibraryGrid({
  images,
  texts,
  currentAssetId,
  selectedAssetId,
  disabled,
  getImageLabel,
  getThumbnailUrl,
  onSelect,
}: MediaLibraryGridProps) {
  return (
    <div
      data-library-grid
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6"
    >
      {images.map((image) => (
        <MediaLibraryCard
          key={image.assetId}
          image={image}
          texts={texts}
          current={image.assetId === currentAssetId}
          selected={image.assetId === selectedAssetId}
          disabled={disabled}
          getImageLabel={getImageLabel}
          getThumbnailUrl={getThumbnailUrl}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}
