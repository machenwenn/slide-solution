"use client";

import { useCallback, useMemo, useState } from "react";
import { useDeckDraft } from "@/lib/deck-draft-context";
import type { GraphicEditorContextValue } from "@/lib/graphic-editor-context";

type GraphicTarget = { slideId: string; elementId: string };

export function useGraphicSelection({
  selectedSlideId,
  writesEnabled,
  trackOperation,
  onOpenProperties,
}: {
  selectedSlideId: string | null;
  writesEnabled: boolean;
  trackOperation: <T>(promise: Promise<T>) => Promise<T | null>;
  onOpenProperties: () => void;
}) {
  const { history } = useDeckDraft();
  const [graphicSelection, setGraphicSelection] = useState<GraphicTarget | null>(null);
  const [graphicEditing, setGraphicEditing] = useState<GraphicTarget | null>(null);

  const selectedGraphicElementId = graphicSelection && graphicSelection.slideId === selectedSlideId
    ? graphicSelection.elementId
    : null;
  const selectedGraphicEditingId = graphicEditing && graphicEditing.slideId === selectedSlideId
    ? graphicEditing.elementId
    : null;

  const selectGraphicElement = useCallback((elementId: string | null) => {
    if (elementId && !writesEnabled) return;
    setGraphicSelection(elementId && selectedSlideId ? { slideId: selectedSlideId, elementId } : null);
    setGraphicEditing(null);
    history.closeGroup();
  }, [history, selectedSlideId, writesEnabled]);

  const editGraphicElement = useCallback((elementId: string | null) => {
    if (elementId && !writesEnabled) return;
    setGraphicEditing(elementId && selectedSlideId ? { slideId: selectedSlideId, elementId } : null);
    if (elementId && selectedSlideId) {
      setGraphicSelection({ slideId: selectedSlideId, elementId });
      onOpenProperties();
    }
    history.closeGroup();
  }, [history, onOpenProperties, selectedSlideId, writesEnabled]);

  const context = useMemo<GraphicEditorContextValue>(() => ({
    slideId: selectedSlideId,
    writesEnabled,
    selectedElementId: selectedGraphicElementId,
    editingElementId: selectedGraphicEditingId,
    selectElement: selectGraphicElement,
    editElement: editGraphicElement,
    trackOperation,
    openProperties: onOpenProperties,
  }), [
    editGraphicElement,
    onOpenProperties,
    selectedGraphicEditingId,
    selectedGraphicElementId,
    selectedSlideId,
    selectGraphicElement,
    trackOperation,
    writesEnabled,
  ]);

  return { context, selectedGraphicElementId };
}
