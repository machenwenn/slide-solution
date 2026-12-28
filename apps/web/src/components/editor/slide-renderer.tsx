"use client";

import type { RefObject } from "react";
import { t } from "@slide-solution/shared";
import { GraphicEditorStage } from "@/components/content-graphic/GraphicEditorStage";
import { getSlideComponents } from "@/components/slides";
import { getSlideEditorComponents } from "@/components/slides/editor-index";
import { slidePreviewProps } from "@/components/slides/preview";
import type { DeckSlide } from "./editor-types";

export function StageProjection({
  deckId,
  slide,
  position,
  workspaceRef,
  focusTitle = false,
  onFocusTitleHandled,
}: {
  deckId: string;
  slide: DeckSlide;
  position: number;
  workspaceRef?: RefObject<HTMLDivElement | null>;
  focusTitle?: boolean;
  onFocusTitleHandled?: () => void;
}) {
  if (slide.data.type === "content" && slide.data.graphic !== undefined) {
    return (
      <GraphicEditorStage
        deckId={deckId}
        slide={slide}
        workspaceRef={workspaceRef}
        focusTitle={focusTitle}
        onFocusTitleHandled={onFocusTitleHandled}
      />
    );
  }
  const components = getSlideComponents(slide.type);
  if (!components) return null;
  const Projector = components.projector;
  return <Projector {...slidePreviewProps(slide, position)} />;
}

export function SlideEditor({ deckId, slide }: { deckId: string; slide: DeckSlide }) {
  const components = getSlideEditorComponents(slide.type);
  if (!components) {
    return <p className="text-ink-muted">{t("editor.unsupported_slide_type", { type: slide.type })}</p>;
  }
  return <components.editor deckId={deckId} slide={slide} />;
}
