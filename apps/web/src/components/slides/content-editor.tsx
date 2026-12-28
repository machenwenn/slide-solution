"use client";

import { useState } from "react";
import {
  t,
} from "@slide-solution/shared";
import { Button } from "@slide-solution/ui";
import { GraphicPresetPicker } from "@/components/content-graphic/GraphicPresetPicker";
import { GraphicPropertiesPanel } from "@/components/content-graphic/GraphicPropertiesPanel";
import { useGraphicCommit } from "@/components/content-graphic/useGraphicCommit";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { contentReviewMessageKey } from "@/lib/content-draft";
import { EditorCommon, SlideEditorFrame } from "./editor";
import type { SlideEditorProps } from "./types";

export function ContentEditor({ deckId, slide }: SlideEditorProps) {
  const state = useGraphicCommit(deckId, slide);
  const editor = state.editor;
  const { store, history, contentWritesEnabled, mediaWritesEnabled } = useDeckDraft();
  const [converting, setConverting] = useState(false);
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
  if (converting) {
    const draft = store.getSnapshot().slides[slide.id];
    return (
      <SlideEditorFrame slide={slide}>
        {reviewNote}
        <GraphicPresetPicker
          mode="convert"
          legacyData={data}
          legacyImageId={draft?.imageId ?? slide.imageId}
          disabled={!contentWritesEnabled || !mediaWritesEnabled}
          onBack={() => setConverting(false)}
          onSelect={(_preset, nextData, imageId) => {
            const current = store.getSnapshot().slides[slide.id];
            history.closeGroup();
            store.setSlideData(
              slide.id,
              nextData,
              null,
              current?.valid ?? true,
              "",
              imageId,
            );
            history.closeGroup();
            setConverting(false);
          }}
        />
      </SlideEditorFrame>
    );
  }
  return (
    <SlideEditorFrame slide={slide}>
      {reviewNote}
      <EditorCommon editor={editor}>
        <label className="flex flex-col gap-1 text-sm">
          {t("editor.body")}
          <textarea
            value={data.body}
            onChange={(e) => editor.update({ body: e.target.value })}
            className="rounded-control border border-line-strong bg-surface px-2 py-1 text-ink"
            rows={6}
          />
        </label>
      </EditorCommon>
      <Button
        type="button"
        variant="outline"
        data-convert-graphic
        onClick={() => setConverting(true)}
      >
        {t("editor.graphic_convert")}
      </Button>
    </SlideEditorFrame>
  );
}
