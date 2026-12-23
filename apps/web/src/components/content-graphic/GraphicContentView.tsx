"use client";

import { useMemo, useState } from "react";
import {
  currentGraphic,
  t,
  type ContentSlideData,
  type contentGraphic,
} from "@slide-solution/shared";
import { createGraphicMediaResolver, type GraphicMediaRequest } from "./media-resolver";
import { ContentGraphicRenderer } from "./render";
import type {
  GraphicMediaResolver,
  GraphicRect,
} from "./render/types";

export interface GraphicContentViewProps extends GraphicMediaRequest {
  readonly data: ContentSlideData;
  readonly className?: string;
  readonly temporaryRects?: Readonly<Record<string, GraphicRect>>;
  readonly temporaryFocal?: Readonly<Record<string, contentGraphic.GraphicPoint>>;
  readonly onOverflowChange?: (elementIds: readonly string[]) => void;
  readonly resolveMedia?: GraphicMediaResolver;
}

export function GraphicContentView({
  data,
  surface,
  pin,
  slideId,
  sessionId,
  className,
  temporaryRects,
  temporaryFocal,
  onOverflowChange,
  resolveMedia,
}: GraphicContentViewProps) {
  const graphic = currentGraphic(data.graphic);
  const [unavailableAssetId, setUnavailableAssetId] = useState<string | null>(null);
  const defaultResolver = useMemo(
    () => createGraphicMediaResolver({ surface, pin, slideId, sessionId }),
    [surface, pin, slideId, sessionId],
  );
  const resolving = useMemo<GraphicMediaResolver>(
    () => async (assetId, requestedSurface) => {
      try {
        const source = await (resolveMedia ?? defaultResolver)(assetId, requestedSurface);
        if (!source) {
          setUnavailableAssetId(assetId);
          return null;
        }
        setUnavailableAssetId((current) => current === assetId ? null : current);
        return source;
      } catch {
        setUnavailableAssetId(assetId);
        return null;
      }
    },
    [defaultResolver, resolveMedia],
  );

  if (data.graphic === undefined) return null;
  if (!graphic) {
    return <p role="alert" className={className}>{t("editor.graphic_unsupported")}</p>;
  }
  return (
    <div className={className} style={{ position: "relative" }}>
      <ContentGraphicRenderer
        document={graphic}
        resolveMedia={resolving}
        surface={surface}
        temporaryRects={temporaryRects}
        temporaryFocal={temporaryFocal}
        onOverflowChange={onOverflowChange}
        className="h-full w-full"
      />
      {unavailableAssetId && (
        <p
          role="status"
          className="absolute inset-x-0 bottom-0 bg-surface/90 px-3 py-2 text-center text-sm text-ink"
        >
          {t("editor.media_unavailable")}
        </p>
      )}
    </div>
  );
}
