import { useCallback } from "react";
import {
  contentDataFromGraphic,
  contentGraphic,
  currentGraphic,
  slideDataSchema,
  type ContentSlideData,
} from "@slide-solution/shared";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { useSlideEditor } from "@/components/slides/editor";
import type { EditorSlide } from "@/components/slides/types";

type GraphicContentV1 = contentGraphic.GraphicContentV1;

export function useGraphicCommit(deckId: string, slide: EditorSlide) {
  const editor = useSlideEditor(deckId, slide);
  const { store, history } = useDeckDraft();
  const data = editor.data as ContentSlideData;
  const commit = useCallback((
    next: GraphicContentV1,
    historyFields: readonly string[],
    isolated = true,
    imageId?: string | null,
  ) => {
    const current = store.getSnapshot().slides[slide.id];
    const base = current?.data ?? data;
    let nextData: ContentSlideData;
    let graphicValid = true;
    try {
      nextData = contentDataFromGraphic(contentGraphic.validateGraphic(next));
    } catch {
      nextData = { ...base, graphic: next } as ContentSlideData;
      graphicValid = false;
    }
    const valid = editor.timerValid && graphicValid && slideDataSchema.safeParse(nextData).success;
    const nextImageId = imageId === undefined ? current?.imageId ?? slide.imageId : imageId;
    if (isolated) history.closeGroup();
    store.setSlideData(
      slide.id,
      nextData,
      current?.timerSeconds ?? slide.timerSeconds,
      valid,
      current?.timerText,
      nextImageId,
      historyFields,
    );
    if (isolated) history.closeGroup();
  }, [data, editor.timerValid, history, slide.id, slide.imageId, slide.timerSeconds, store]);
  const draft = store.getSnapshot().slides[slide.id];
  const lastValid = draft?.lastValidData.type === "content" ? draft.lastValidData : null;
  const stageData = !currentGraphic(data.graphic) && lastValid?.graphic !== undefined ? lastValid : data;
  return { data, stageData, editor, commit };
}
