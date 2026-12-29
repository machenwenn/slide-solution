"use client";

import React from "react";
import { useEffect, useRef, useState } from "react";
import type { contentGraphic } from "@slide-solution/shared";
import { computeGraphicImageLayout } from "./image-layout";
import { graphicPlaybackUrl } from "./playback";
import type {
  GraphicMediaResolver,
  GraphicMediaSource,
  GraphicMediaSurface,
  GraphicRect,
} from "./types";

interface GraphicImageProps {
  readonly element: contentGraphic.GraphicImageElement;
  readonly rect: GraphicRect;
  readonly resolveMedia: GraphicMediaResolver;
  readonly surface: GraphicMediaSurface;
  readonly diagnostics?: boolean;
  readonly rotation?: number;
  readonly stackOrder?: number;
  readonly fetchPriority?: "high" | "auto" | "low";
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
  resolveMedia,
  surface,
  diagnostics = true,
  rotation = 0,
  stackOrder,
  fetchPriority = "auto",
  onMediaAvailabilityChange,
}: GraphicImageProps) {
  const imageRef = useRef<HTMLImageElement>(null);
  const [source, setSource] = useState<GraphicMediaSource | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const assetId = element.assetId;

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setSource(null);
    setLoadedKey(null);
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

  const sourceUrl = source
    ? graphicPlaybackUrl(source.url, source.mime, reducedMotion)
    : null;
  const loaded = sourceUrl !== null && loadedKey === sourceUrl;

  useEffect(() => {
    const image = imageRef.current;
    if (!image?.complete || !assetId || !sourceUrl) return;
    if (image.naturalWidth > 0) {
      setLoadedKey(sourceUrl);
      onMediaAvailabilityChange?.(assetId, true);
    } else {
      setLoadedKey(null);
      setFailed(true);
      onMediaAvailabilityChange?.(assetId, false);
    }
  }, [assetId, onMediaAvailabilityChange, sourceUrl]);

  const state = !assetId ? "empty" : failed ? "error" : loaded ? "ready" : "loading";
  const layout = source ? computeGraphicImageLayout(element, rect, source) : null;
  return (
    <div
      data-element-id={diagnostics ? element.id : undefined}
      data-media-state={diagnostics ? state : undefined}
      role="img"
      aria-label={element.alt}
      className="absolute overflow-hidden"
      style={{
        zIndex: stackOrder,
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        transform: rotation === 0 ? undefined : `rotate(${rotation}deg)`,
        transformOrigin: rotation === 0 ? undefined : "center",
      }}
    >
      {source && layout && sourceUrl
        ? React.createElement("img", {
            key: sourceUrl,
            ref: imageRef,
            src: sourceUrl,
            alt: element.alt,
            draggable: false,
            // Slide images are above-the-fold content: load eagerly. The
            // largest visible image gets high fetch priority; secondary
            // images stay at auto so they do not compete with the primary.
            loading: "eager",
            fetchPriority,
            "data-media-mime": diagnostics ? source.mime : undefined,
            "data-static-frame": diagnostics && source.mime === "image/gif" && reducedMotion ? "true" : undefined,
            onLoad: () => {
              setLoadedKey(sourceUrl);
              onMediaAvailabilityChange?.(source.assetId, true);
            },
            onError: () => {
              setLoadedKey(null);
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
