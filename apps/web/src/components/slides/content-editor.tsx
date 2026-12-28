"use client";

import { GraphicPropertiesPanel } from "@/components/content-graphic/GraphicPropertiesPanel";
import { useGraphicCommit } from "@/components/content-graphic/useGraphicCommit";
import { SlideEditorFrame } from "./editor";
import type { SlideEditorProps } from "./types";

export function ContentEditor({ deckId, slide }: SlideEditorProps) {
  const state = useGraphicCommit(deckId, slide);
  if (state.data.type === "content" && state.data.graphic !== undefined) {
    return (
      <SlideEditorFrame slide={slide}>
        <GraphicPropertiesPanel
          deckId={deckId}
          slide={slide}
          state={state}
        />
      </SlideEditorFrame>
    );
  }
  return (
    <SlideEditorFrame slide={slide}>
      <p role="note" className="text-sm text-ink-muted">
        Unsupported content format
      </p>
    </SlideEditorFrame>
  );
}
