"use client";

import { t } from "@slide-solution/shared";
import { Textarea } from "@slide-solution/ui";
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
  // Legacy (non-graphic) content writes are retired: the body stays
  // visible but read-only. The shared Textarea provides the control
  // styling; no raw className overrides (they would conflict with the
  // component's own padding utilities).
  return (
    <SlideEditorFrame slide={slide}>
      {reviewNote}
      <EditorCommon editor={editor} disabled>
        <label className="flex flex-col gap-2 text-sm font-medium text-ink">
          {t("editor.body")}
          <Textarea
            size="sm"
            value={data.body}
            disabled
            rows={6}
          />
        </label>
      </EditorCommon>
    </SlideEditorFrame>
  );
}
