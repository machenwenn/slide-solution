"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDeckDraft } from "@/lib/deck-draft-context";
import type { GraphicEditorContextValue } from "@/lib/graphic-editor-context";
import type { MediaPickerCapabilities } from "@/components/media-picker/types";

type GraphicTarget = { slideId: string; elementId: string };

export function useGraphicSelection({
  selectedSlideId,
  writesEnabled,
  version2WritesEnabled,
  trackOperation,
  onOpenProperties,
  mediaCapabilities,
}: {
  selectedSlideId: string | null;
  writesEnabled: boolean;
  version2WritesEnabled: boolean;
  trackOperation: <T>(promise: Promise<T>) => Promise<T | null>;
  onOpenProperties: () => void;
  mediaCapabilities: MediaPickerCapabilities;
}) {
  const { history } = useDeckDraft();
  const [graphicSelection, setGraphicSelection] = useState<GraphicTarget | null>(null);
  const [graphicEditing, setGraphicEditing] = useState<GraphicTarget | null>(null);
  const imagePicker = useRef<{ readonly elementId: string; readonly open: () => void } | null>(null);
  const pendingImagePicker = useRef<string | null>(null);

  const selectedGraphicElementId = graphicSelection && graphicSelection.slideId === selectedSlideId
    ? graphicSelection.elementId
    : null;
  const selectedGraphicEditingId = graphicEditing && graphicEditing.slideId === selectedSlideId
    ? graphicEditing.elementId
    : null;

  // A picker requested on a previous slide must never reopen on a different
  // document, even when both graphics reuse the same element IDs.
  useEffect(() => {
    pendingImagePicker.current = null;
    setGraphicSelection(null);
    setGraphicEditing(null);
    history.closeGroup();
  }, [history, selectedSlideId]);

  const selectGraphicElement = useCallback((elementId: string | null) => {
    pendingImagePicker.current = null;
    setGraphicSelection(elementId && selectedSlideId ? { slideId: selectedSlideId, elementId } : null);
    setGraphicEditing(null);
    history.closeGroup();
  }, [history, selectedSlideId]);

  const editGraphicElement = useCallback((elementId: string | null) => {
    if (elementId && !writesEnabled) return;
    pendingImagePicker.current = null;
    setGraphicEditing(elementId && selectedSlideId ? { slideId: selectedSlideId, elementId } : null);
    if (elementId && selectedSlideId) {
      setGraphicSelection({ slideId: selectedSlideId, elementId });
      onOpenProperties();
    }
    history.closeGroup();
  }, [history, onOpenProperties, selectedSlideId, writesEnabled]);

  const registerImagePicker = useCallback((elementId: string, open: () => void) => {
    imagePicker.current = { elementId, open };
    if (pendingImagePicker.current === elementId) {
      pendingImagePicker.current = null;
      open();
    }
    return () => {
      if (imagePicker.current?.elementId === elementId) imagePicker.current = null;
    };
  }, []);

  const openImagePicker = useCallback((elementId: string) => {
    const current = imagePicker.current;
    if (current?.elementId === elementId) {
      pendingImagePicker.current = null;
      current.open();
      return;
    }
    if (!writesEnabled) {
      if (!selectedSlideId) return;
      setGraphicSelection({ slideId: selectedSlideId, elementId });
      setGraphicEditing(null);
      onOpenProperties();
      pendingImagePicker.current = elementId;
      history.closeGroup();
      return;
    }
    editGraphicElement(elementId);
    pendingImagePicker.current = elementId;
  }, [editGraphicElement, history, onOpenProperties, selectedSlideId, writesEnabled]);

  const context = useMemo<GraphicEditorContextValue>(() => ({
    slideId: selectedSlideId,
    writesEnabled,
    version2WritesEnabled,
    selectedElementId: selectedGraphicElementId,
    editingElementId: selectedGraphicEditingId,
    selectElement: selectGraphicElement,
    editElement: editGraphicElement,
    trackOperation,
    openProperties: onOpenProperties,
    mediaCapabilities,
    openImagePicker,
    registerImagePicker,
  }), [
    editGraphicElement,
    mediaCapabilities,
    onOpenProperties,
    openImagePicker,
    registerImagePicker,
    selectedGraphicEditingId,
    selectedGraphicElementId,
    selectedSlideId,
    selectGraphicElement,
    trackOperation,
    version2WritesEnabled,
    writesEnabled,
  ]);

  return { context, selectedGraphicElementId };
}
