"use client";

import { useCallback, useMemo, useState } from "react";
import type { contentGraphic } from "@slide-solution/shared";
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
  const [graphicOverflow, setGraphicOverflow] = useState<Record<string, readonly string[]>>({});
  const [graphicFocalPreview, setGraphicFocalPreview] = useState<(GraphicTarget & {
    point: contentGraphic.GraphicPoint;
  }) | null>(null);

  const selectedGraphicElementId = graphicSelection && graphicSelection.slideId === selectedSlideId
    ? graphicSelection.elementId
    : null;
  const selectedGraphicEditingId = graphicEditing && graphicEditing.slideId === selectedSlideId
    ? graphicEditing.elementId
    : null;
  const selectedGraphicFocalPreview = useMemo(() => graphicFocalPreview &&
    graphicFocalPreview.slideId === selectedSlideId &&
    graphicFocalPreview.elementId === selectedGraphicElementId
    ? { elementId: graphicFocalPreview.elementId, point: graphicFocalPreview.point }
    : null, [graphicFocalPreview, selectedGraphicElementId, selectedSlideId]);

  const selectGraphicElement = useCallback((elementId: string | null) => {
    if (elementId && !writesEnabled) return;
    setGraphicSelection(elementId && selectedSlideId ? { slideId: selectedSlideId, elementId } : null);
    setGraphicEditing(null);
    setGraphicFocalPreview(null);
    history.closeGroup();
  }, [history, selectedSlideId, writesEnabled]);

  const editGraphicElement = useCallback((elementId: string | null) => {
    if (elementId && !writesEnabled) return;
    setGraphicEditing(elementId && selectedSlideId ? { slideId: selectedSlideId, elementId } : null);
    if (elementId && selectedSlideId) {
      setGraphicSelection({ slideId: selectedSlideId, elementId });
      onOpenProperties();
    }
    setGraphicFocalPreview(null);
    history.closeGroup();
  }, [history, onOpenProperties, selectedSlideId, writesEnabled]);

  const setCurrentGraphicOverflow = useCallback((ids: readonly string[]) => {
    if (!selectedSlideId) return;
    setGraphicOverflow((current) => {
      const previous = current[selectedSlideId] ?? [];
      if (previous.length === ids.length && previous.every((id, index) => id === ids[index])) {
        return current;
      }
      return { ...current, [selectedSlideId]: ids };
    });
  }, [selectedSlideId]);

  const previewGraphicFocal = useCallback((elementId: string, point: contentGraphic.GraphicPoint | null) => {
    if (!selectedSlideId) return;
    setGraphicFocalPreview(point ? { slideId: selectedSlideId, elementId, point } : null);
  }, [selectedSlideId]);

  const context = useMemo<GraphicEditorContextValue>(() => ({
    slideId: selectedSlideId,
    writesEnabled,
    selectedElementId: selectedGraphicElementId,
    editingElementId: selectedGraphicEditingId,
    overflowIds: selectedSlideId ? graphicOverflow[selectedSlideId] ?? [] : [],
    focalPreview: selectedGraphicFocalPreview,
    selectElement: selectGraphicElement,
    editElement: editGraphicElement,
    setOverflowIds: setCurrentGraphicOverflow,
    previewFocal: previewGraphicFocal,
    trackOperation,
    openProperties: onOpenProperties,
  }), [
    editGraphicElement,
    graphicOverflow,
    onOpenProperties,
    previewGraphicFocal,
    selectedGraphicEditingId,
    selectedGraphicElementId,
    selectedGraphicFocalPreview,
    selectedSlideId,
    selectGraphicElement,
    setCurrentGraphicOverflow,
    trackOperation,
    writesEnabled,
  ]);

  const clearFocalPreview = useCallback(() => setGraphicFocalPreview(null), []);
  const showGraphicOverflow = useCallback((slideId: string, elementId: string, ids: readonly string[]) => {
    setGraphicSelection({ slideId, elementId });
    setGraphicOverflow((current) => ({ ...current, [slideId]: ids }));
  }, []);

  return {
    context,
    selectedGraphicElementId,
    clearFocalPreview,
    showGraphicOverflow,
  };
}
