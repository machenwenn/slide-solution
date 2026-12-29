"use client";

import React, { useEffect, useRef, useState } from "react";
import { Button } from "@slide-solution/ui";
import {
  computeGridLayout,
  DESKTOP_LAYOUT,
  MOBILE_LAYOUT,
  type GridLayoutRow,
} from "./grid-layout";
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

const MOBILE_BREAKPOINT = 640;

function useContainerWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    setWidth(element.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function MediaLibraryCard({
  image,
  texts,
  current,
  selected,
  disabled,
  width,
  height,
  getImageLabel,
  getThumbnailUrl,
  onSelect,
}: {
  readonly image: MediaPickerImage;
  readonly texts: MediaPickerTexts;
  readonly current: boolean;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly width: number;
  readonly height: number;
  readonly getImageLabel: MediaPickerFormatters["getImageLabel"];
  readonly getThumbnailUrl: MediaPickerFormatters["getThumbnailUrl"];
  readonly onSelect: (image: MediaPickerImage) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const label = getImageLabel(image);
  return (
    <div
      className="relative shrink-0"
      data-library-image={image.assetId}
      style={{ width, height }}
    >
      <button
        type="button"
        aria-label={current ? `${label} — ${texts.currentImage}` : label}
        aria-current={current ? "true" : undefined}
        aria-pressed={selected}
        disabled={disabled}
        className={`group relative flex h-full w-full items-center justify-center overflow-hidden rounded-control border bg-surface-muted p-1 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60 ${selected ? "border-2 border-primary" : current ? "border-2 border-line-strong" : "border-line-strong hover:border-primary"}`}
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
  const [containerRef, containerWidth] = useContainerWidth();
  // Before the first measurement, fall back to an estimate of the dialog's
  // content width so tiles render with reserved dimensions immediately.
  const effectiveWidth = containerWidth > 0 ? containerWidth : 720;
  const preset = effectiveWidth < MOBILE_BREAKPOINT ? MOBILE_LAYOUT : DESKTOP_LAYOUT;
  const rows: GridLayoutRow[] = computeGridLayout(images, { ...preset, containerWidth: effectiveWidth });

  return (
    <div ref={containerRef} data-library-grid className="flex flex-col" style={{ gap: preset.gap }}>
      {rows.map((row) => (
        <div
          key={row.items.map((item) => item.assetId).join(":")}
          className="flex"
          style={{ gap: preset.gap, height: row.height }}
        >
          {row.items.map((item) => {
            const image = images.find((candidate) => candidate.assetId === item.assetId);
            if (!image) return null;
            return (
              <MediaLibraryCard
                key={item.assetId}
                image={image}
                texts={texts}
                current={item.assetId === currentAssetId}
                selected={item.assetId === selectedAssetId}
                disabled={disabled}
                width={item.width}
                height={item.height}
                getImageLabel={getImageLabel}
                getThumbnailUrl={getThumbnailUrl}
                onSelect={onSelect}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}
