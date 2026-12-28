"use client";

import { t } from "@slide-solution/shared";
import { GraphicPropertiesPanel } from "@/components/content-graphic/GraphicPropertiesPanel";
import { useGraphicCommit } from "@/components/content-graphic/useGraphicCommit";
import { contentReviewMessageKey } from "@/lib/content-draft";
import { EditorCommon, SlideEditorFrame } from "./editor";
import type { SlideEditorProps } from "./types";

export function ContentEditor({ deckId, slide }: SlideEditorProps) {
  const state = useGraphicCommit(deckId, slide);
  const editor = state.editor;
  const data = state.data;
  const reviewNote = slide.contentReview ? (
    <p
      role="note"
      data-content-review={slide.contentReview.reason}
      className="text-sm text-ink-muted"
    >
      {t(contentReviewMessageKey(slide.contentReview.reason))}
    </p>
  ) : null;
  if (data.graphic !== undefined) {
    return (
      <SlideEditorFrame slide={slide}>
        {reviewNote}
        <GraphicPropertiesPanel
          deckId={deckId}
          slide={slide}
          state={state}
          explicitSource={slide.contentReview !== undefined}
        />
      </SlideEditorFrame>
    );
  }
  return (
    <SlideEditorFrame slide={slide}>
      {reviewNote}
      <EditorCommon editor={editor} disabled>
        <label className="flex flex-col gap-1 text-sm">
          {t("editor.body")}
          <textarea
            value={data.body}
            disabled
            className="rounded-control border border-line-strong bg-surface px-2 py-1 text-ink"
            rows={6}
          />
        </label>
      </EditorCommon>
    </SlideEditorFrame>
  );
}
