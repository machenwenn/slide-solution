"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { t, type ContentSlideData } from "@slide-solution/shared";
import { useLocale } from "@slide-solution/ui";
import { GraphicContentView } from "@/components/content-graphic/GraphicContentView";
import { SlideTypeIcon } from "@/components/slides/icons";
import { ContentStaticView } from "@/components/slides/content";
import {
  STAGE_REFERENCE_HEIGHT,
  STAGE_REFERENCE_WIDTH,
} from "./slide-stage-geometry";
import { slideTileKind } from "./slide-tile-kind";
import { useNearVisible } from "./use-near-visible";
import type { DeckSlide } from "./editor-types";

// Read-only tile visual shared by every navigator host. The slot is
// decorative (aria-hidden, pointer-transparent): the surrounding selection
// button carries the accessible name with position and localized type.
// Interactive editors, portals, pickers and gesture listeners are never
// mounted here.

function ScaledReferenceCanvas({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setWidth(element.clientWidth);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scale = width > 0 ? width / STAGE_REFERENCE_WIDTH : 0;
  return (
    <div ref={ref} className={className} style={{ position: "relative", overflow: "hidden" }}>
      {scale > 0 && (
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: STAGE_REFERENCE_WIDTH,
            height: STAGE_REFERENCE_HEIGHT,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

function ClassicContentThumbnail({ data }: { data: ContentSlideData }) {
  // The full 1280×720 reference canvas is fitted once, anchored top left,
  // with the same wrapper composition as the main stage: a blank slide
  // looks blank instead of falling back to a generic icon.
  return (
    <ScaledReferenceCanvas className="h-full w-full">
      <div className="flex h-full w-full flex-col items-center justify-center overflow-hidden bg-canvas p-8 text-ink">
        <ContentStaticView title={data.title} body={data.body} />
      </div>
    </ScaledReferenceCanvas>
  );
}

function GraphicThumbnail({ slide }: { slide: DeckSlide }) {
  const [ref, near] = useNearVisible<HTMLDivElement>();
  const data = slide.data as ContentSlideData;
  return (
    <div ref={ref} className="h-full w-full">
      {near && (
        <GraphicContentView
          data={data}
          imageId={slide.imageId}
          surface="thumbnail"
          slideId={slide.id}
          className="h-full w-full"
        />
      )}
    </div>
  );
}

export function SlideTileVisual({
  slide,
  className,
}: {
  slide: DeckSlide;
  className?: string;
}) {
  useLocale();
  const kind = slideTileKind(slide.type, slide.data);
  return (
    <div className={`pointer-events-none ${className ?? ""}`} aria-hidden="true">
      {kind === "classic-content" ? (
        <ClassicContentThumbnail data={slide.data as ContentSlideData} />
      ) : kind === "graphic-content" ? (
        <GraphicThumbnail slide={slide} />
      ) : kind === "graphic-unsupported" ? (
        <div className="flex h-full w-full items-center justify-center bg-surface-muted p-2 text-center text-xs leading-snug text-ink-muted">
          {t("editor.graphic_thumbnail_unavailable")}
        </div>
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-surface-muted">
          <SlideTypeIcon
            type={slide.type}
            className={kind === "quiz" ? "h-8 w-8 text-ink-muted" : "h-7 w-7 text-ink-muted"}
          />
        </div>
      )}
    </div>
  );
}
