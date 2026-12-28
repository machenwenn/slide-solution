"use client";

import React, { useCallback, useMemo, useState, type Ref } from "react";
import { readContentSlide, t, type ContentSlideData } from "@slide-solution/shared";
import { Button } from "@slide-solution/ui";
import {
  createGraphicMediaResolver,
  type GraphicMediaRequest,
} from "./media-resolver";
import { ContentGraphicRenderer } from "./render";
import type { GraphicMediaResolver, GraphicRect } from "./render/types";

export interface GraphicContentViewProps extends GraphicMediaRequest {
  readonly data: ContentSlideData;
  readonly imageId?: string | null;
  readonly className?: string;
  readonly temporaryRects?: Readonly<Record<string, GraphicRect>>;
  readonly temporaryRotations?: Readonly<Record<string, number>>;
  readonly resolveMedia?: GraphicMediaResolver;
  readonly viewportRef?: Ref<HTMLDivElement>;
}

export function GraphicContentView({
  data,
  imageId,
  surface,
  pin,
  slideId,
  sessionId,
  className,
  temporaryRects,
  temporaryRotations,
  resolveMedia,
  viewportRef,
}: GraphicContentViewProps) {
  const reading = readContentSlide({ slideId: slideId ?? "preview", data, imageId });
  const [unavailableAssetId, setUnavailableAssetId] = useState<string | null>(null);
  const [mediaRetry, setMediaRetry] = useState(0);
  const onMediaAvailabilityChange = useCallback((assetId: string, available: boolean) => {
    setUnavailableAssetId((current) => {
      if (!available) return assetId;
      return current === assetId ? null : current;
    });
  }, []);
  const request = useMemo<GraphicMediaRequest>(
    () => ({ surface, pin, slideId, sessionId }),
    [surface, pin, slideId, sessionId],
  );
  const defaultResolver = useMemo(() => createGraphicMediaResolver(request), [request]);
  const resolving = useMemo<GraphicMediaResolver>(
    () => async (assetId, requestedSurface) => {
      try {
        return await (resolveMedia ?? defaultResolver)(assetId, requestedSurface);
      } catch {
        return null;
      }
    },
    [defaultResolver, resolveMedia],
  );

  if (reading.status === "review" && reading.source === "classic") return null;
  if (reading.status === "blocked") {
    return <p role="alert" className={className}>{t("editor.graphic_unsupported")}</p>;
  }
  const graphic = reading.status === "ready" ? reading.graphic : reading.candidate?.graphic;
  if (!graphic) {
    return <p role="alert" className={className}>{t("editor.graphic_unsupported")}</p>;
  }
  const mediaUnavailable = unavailableAssetId !== null && Object.values(graphic.elements).some(
    (element) => element.kind === "image" && element.assetId === unavailableAssetId,
  );
  return (
    <div className={className} style={{ position: "relative" }}>
      <ContentGraphicRenderer
        key={mediaRetry}
        document={graphic}
        resolveMedia={resolving}
        surface={surface}
        temporaryRects={temporaryRects}
        temporaryRotations={temporaryRotations}
        viewportRef={viewportRef}
        diagnostics={surface !== "thumbnail"}
        onMediaAvailabilityChange={onMediaAvailabilityChange}
        className="h-full w-full"
      />
      {mediaUnavailable && surface === "thumbnail" ? (
        <div
          aria-hidden="true"
          data-thumbnail-media-fallback
          className="absolute inset-x-0 bottom-0 z-30 bg-surface/90 px-2 py-1 text-center text-xs text-ink"
        >
          {t("editor.graphic_thumbnail_unavailable")}
        </div>
      ) : mediaUnavailable ? (
        <div
          role="status"
          className="absolute inset-x-0 bottom-0 z-30 flex flex-col items-center gap-2 bg-surface/90 px-3 py-2 text-center text-sm text-ink"
        >
          <p>{t("editor.media_unavailable")}</p>
          {surface === "editor" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-media-retry
              onClick={() => {
                setUnavailableAssetId(null);
                setMediaRetry((current) => current + 1);
              }}
            >
              {t("editor.graphic_media_retry")}
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}
