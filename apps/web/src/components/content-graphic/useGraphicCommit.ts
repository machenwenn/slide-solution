import { useCallback } from "react";
import {
  contentDataFromGraphic,
  type contentGraphic,
  currentGraphicDocument,
  slideDataSchema,
  type ContentSlideData,
} from "@slide-solution/shared";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { useSlideEditor } from "@/components/slides/editor";
import type { EditorSlide } from "@/components/slides/types";

type GraphicContentDocument = contentGraphic.GraphicContentDocument;

export function useGraphicCommit(deckId: string, slide: EditorSlide) {
  const editor = useSlideEditor(deckId, slide);
  const { store, history } = useDeckDraft();
  const data = slide.contentReview?.candidateData && slide.data.type === "content" && slide.data.graphic !== undefined
    ? slide.data
    : editor.data as ContentSlideData;
  const commit = useCallback((
    next: GraphicContentDocument,
    historyFields: readonly string[],
    isolated = true,
    imageId?: string | null,
  ) => {
    const current = store.getSnapshot().slides[slide.id];
    const base = current?.data ?? data;
    let nextData: ContentSlideData;
    let graphicValid = true;
    try {
      nextData = contentDataFromGraphic(next);
    } catch {
      nextData = { ...base, graphic: next } as ContentSlideData;
      graphicValid = false;
    }
    const valid = graphicValid && slideDataSchema.safeParse(nextData).success;
    const nextImageId = next.schemaVersion === 2
      ? null
      : imageId === undefined ? current?.imageId ?? slide.imageId : imageId;
    if (isolated) history.closeGroup();
    store.setSlideData(
      slide.id,
      nextData,
      null,
      valid,
      "",
      nextImageId,
      historyFields,
    );
    if (isolated) history.closeGroup();
  }, [data, history, slide.id, slide.imageId, store]);
  const draft = store.getSnapshot().slides[slide.id];
  const lastValid = draft?.lastValidData.type === "content" ? draft.lastValidData : null;
  const stageData = !currentGraphicDocument(data.graphic) && lastValid?.graphic !== undefined ? lastValid : data;
  return { data, stageData, editor, commit };
}
