"use client";

import React from "react";
import { useEffect, useRef, useState } from "react";
import type { contentGraphic } from "@slide-solution/shared";
import { computeGraphicImageLayout } from "./image-layout";
import type {
  GraphicMediaResolver,
  GraphicMediaSource,
  GraphicMediaSurface,
  GraphicRect,
} from "./types";

interface GraphicImageProps {
  readonly element: contentGraphic.GraphicImageElement;
  readonly rect: GraphicRect;
  readonly focal?: contentGraphic.GraphicPoint;
  readonly resolveMedia: GraphicMediaResolver;
  readonly surface: GraphicMediaSurface;
  readonly onMediaAvailabilityChange?: (assetId: string, available: boolean) => void;
}

function validSource(source: GraphicMediaSource | null, assetId: string): source is GraphicMediaSource {
  return (
    source !== null &&
    source.assetId === assetId &&
    source.url.length > 0 &&
    Number.isFinite(source.width) &&
    Number.isFinite(source.height) &&
    source.width > 0 &&
    source.height > 0
  );
}

export function GraphicImage({
  element,
  rect,
  focal,
  resolveMedia,
  surface,
  onMediaAvailabilityChange,
}: GraphicImageProps) {
  const imageRef = useRef<HTMLImageElement>(null);
  const [source, setSource] = useState<GraphicMediaSource | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const assetId = element.assetId;

  useEffect(() => {
    let cancelled = false;
    setSource(null);
    setLoaded(false);
    setFailed(false);
    if (!assetId) return () => { cancelled = true; };
    Promise.resolve(resolveMedia(assetId, surface))
      .then((resolved) => {
        if (cancelled) return;
        if (!validSource(resolved, assetId)) {
          setFailed(true);
          onMediaAvailabilityChange?.(assetId, false);
          return;
        }
        setSource(resolved);
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
          onMediaAvailabilityChange?.(assetId, false);
        }
      });
    return () => { cancelled = true; };
  }, [assetId, onMediaAvailabilityChange, resolveMedia, surface]);

  useEffect(() => {
    const image = imageRef.current;
    if (!image?.complete || !assetId) return;
    if (image.naturalWidth > 0) {
      setLoaded(true);
      onMediaAvailabilityChange?.(assetId, true);
    } else {
      setFailed(true);
      onMediaAvailabilityChange?.(assetId, false);
    }
  }, [assetId, onMediaAvailabilityChange, source]);

  const state = !assetId ? "empty" : failed ? "error" : loaded ? "ready" : "loading";
  const layout = source ? computeGraphicImageLayout(focal ? { ...element, focal } : element, rect, source) : null;
  return (
    <div
      data-element-id={element.id}
      data-media-state={state}
      role="img"
      aria-label={element.alt}
      className={`absolute overflow-hidden ${state === "empty" ? "" : "bg-surface-muted"}`}
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
    >
      {state === "error"
        ? React.createElement("span", { "aria-hidden": true, className: "block h-full w-full bg-surface-muted" })
        : null}
      {source && layout
        ? React.createElement("img", {
            ref: imageRef,
            src: source.url,
            alt: element.alt,
            draggable: false,
            onLoad: () => {
              setLoaded(true);
              onMediaAvailabilityChange?.(source.assetId, true);
            },
            onError: () => {
              setLoaded(false);
              setFailed(true);
              onMediaAvailabilityChange?.(source.assetId, false);
            },
            style: {
              position: "absolute",
              left: layout.image.x,
              top: layout.image.y,
              width: layout.image.width,
              height: layout.image.height,
              maxWidth: "none",
              opacity: loaded ? 1 : 0,
            },
          })
        : null}
      {state === "loading" ? <span aria-hidden="true" className="block h-full w-full motion-safe:animate-pulse" /> : null}
    </div>
  );
}
