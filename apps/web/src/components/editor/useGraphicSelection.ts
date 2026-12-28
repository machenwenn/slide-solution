"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { currentGraphicDocument, type ContentReadingReviewReason, type contentGraphic } from "@slide-solution/shared";
import { useDeckDraft } from "@/lib/deck-draft-context";
import type {
  GraphicEditorContextValue,
  GraphicElementCommands,
  GraphicSelectionSnapshot,
} from "@/lib/graphic-editor-context";
import type { MediaPickerCapabilities } from "@/components/media-picker/types";
import type { CommandReplayNotice } from "@/lib/editor-commands";
import { graphicModalInputTarget, graphicTextEntryTarget } from "@/lib/graphic-keyboard";

type GraphicContentDocument = contentGraphic.GraphicContentDocument;
type ElementCommand = keyof GraphicElementCommands;

interface ReplaySelectionSnapshot {
  readonly slideId: string;
  readonly selection: GraphicSelectionSnapshot | null;
  readonly graphic: GraphicContentDocument | null;
  readonly version: number;
}

interface PendingReplaySelection {
  readonly slideId: string;
  readonly ids: readonly string[];
  readonly primaryElementId: string | null;
  readonly version: number;
}

export function useGraphicSelection({
  selectedSlideId,
  availableElementIds,
  writesEnabled,
  contentWritesEnabled,
  mediaWritesEnabled,
  contentReviewReason,
  trackOperation,
  onOpenProperties,
  mediaCapabilities,
}: {
  selectedSlideId: string | null;
  availableElementIds: readonly string[];
  writesEnabled: boolean;
  contentWritesEnabled: boolean;
  mediaWritesEnabled: boolean;
  contentReviewReason?: ContentReadingReviewReason;
  trackOperation: <T>(promise: Promise<T>) => Promise<T | null>;
  onOpenProperties: () => void;
  mediaCapabilities: MediaPickerCapabilities;
}) {
  const { store, history } = useDeckDraft();
  const [selection, setSelection] = useState<GraphicSelectionSnapshot | null>(null);
  const [multiSelectMode, setMultiSelectModeState] = useState(false);
  const [alignmentTargetOverride, setAlignmentTargetOverride] = useState<contentGraphic.GraphicArrangementTarget | null>(null);
  const [magnetismEnabled, setMagnetismEnabled] = useState(true);
  const [replayRevision, setReplayRevision] = useState(0);
  const selectionRef = useRef(selection);
  const selectedSlideRef = useRef(selectedSlideId);
  const imagePicker = useRef<{ readonly elementId: string; readonly open: () => void } | null>(null);
  const pendingImagePicker = useRef<string | null>(null);
  const elementCommands = useRef<{ readonly slideId: string; readonly commands: GraphicElementCommands } | null>(null);
  const replaySelection = useRef<ReplaySelectionSnapshot | null>(null);
  const pendingReplaySelection = useRef<PendingReplaySelection | null>(null);
  const selectionVersion = useRef(0);

  useEffect(() => {
    selectionRef.current = selection;
    selectedSlideRef.current = selectedSlideId;
  });

  const current = selection?.slideId === selectedSlideId ? selection : null;
  const selectedElementIds = useMemo(() => current?.selectedElementIds ?? [], [current]);
  const alignmentTarget = alignmentTargetOverride ?? (selectedElementIds.length > 1 ? "selection" : "slide");
  const primaryElementId = current?.primaryElementId ?? null;
  const editingElementId = current?.editingElementId ?? null;
  const availableKey = availableElementIds.join("\u0000");

  const readGraphic = useCallback((slideId: string | null): GraphicContentDocument | null => {
    if (!slideId) return null;
    const draft = store.getSnapshot().slides[slideId];
    const data = draft?.contentReview?.candidateData ?? draft?.data;
    if (data?.type !== "content") return null;
    return currentGraphicDocument(data.graphic);
  }, [store]);

  useEffect(() => {
    selectionVersion.current += 1;
    pendingImagePicker.current = null;
    replaySelection.current = null;
    pendingReplaySelection.current = null;
    setSelection(null);
    setMultiSelectModeState(false);
    setAlignmentTargetOverride(null);
    history.closeGroup();
  }, [history, selectedSlideId]);

  useEffect(() => {
    const available = new Set(availableKey ? availableKey.split("\u0000") : []);
    setSelection((state) => {
      if (!state || state.slideId !== selectedSlideId) return state;
      const ids = state.selectedElementIds.filter((id) => available.has(id));
      const primaryElementId = state.primaryElementId && ids.includes(state.primaryElementId)
        ? state.primaryElementId
        : ids[ids.length - 1] ?? null;
      const editingElementId = state.editingElementId && ids.includes(state.editingElementId)
        ? state.editingElementId
        : null;
      if (ids.length === state.selectedElementIds.length && primaryElementId === state.primaryElementId &&
        editingElementId === state.editingElementId) return state;
      return ids.length > 0 ? { ...state, selectedElementIds: ids, primaryElementId, editingElementId } : null;
    });
  }, [availableKey, selectedSlideId]);

  useEffect(() => {
    const pending = pendingReplaySelection.current;
    if (!pending) return;
    if (pending.slideId !== selectedSlideId || pending.version !== selectionVersion.current) {
      pendingReplaySelection.current = null;
      return;
    }
    const available = new Set(availableElementIds);
    if (!pending.ids.every((id) => available.has(id))) return;
    pendingReplaySelection.current = null;
    setSelection(pending.ids.length > 0 ? {
      slideId: pending.slideId,
      selectedElementIds: pending.ids,
      primaryElementId: pending.primaryElementId,
      editingElementId: null,
    } : null);
  }, [availableElementIds, availableKey, replayRevision, selectedSlideId]);

  useEffect(() => {
    const listener = (notice: CommandReplayNotice) => {
      if (notice.phase === "before") {
        pendingReplaySelection.current = null;
        const slideId = selectedSlideRef.current;
        const state = selectionRef.current;
        replaySelection.current = slideId ? {
          slideId,
          selection: state?.slideId === slideId ? state : null,
          graphic: readGraphic(slideId),
          version: selectionVersion.current,
        } : null;
        return;
      }
      const before = replaySelection.current;
      replaySelection.current = null;
      pendingReplaySelection.current = null;
      if (!before || before.slideId !== selectedSlideRef.current ||
        selectionVersion.current !== before.version ||
        history.resolveEntity(notice.entry.entityId) !== before.slideId) return;
      const after = readGraphic(before.slideId);
      if (!before.graphic || !after) return;
      const validIds = before.selection?.selectedElementIds.filter((id) => after.elements[id]) ?? [];
      const restoredIds = after.elementOrder.filter((id) =>
        after.elements[id] && !before.graphic?.elements[id] && !validIds.includes(id),
      );
      const ids = [...validIds, ...restoredIds];
      const primaryElementId = restoredIds[restoredIds.length - 1] ??
        (before.selection?.primaryElementId && validIds.includes(before.selection.primaryElementId)
          ? before.selection.primaryElementId
          : validIds[validIds.length - 1] ?? null);
      pendingReplaySelection.current = {
        slideId: before.slideId,
        ids,
        primaryElementId,
        version: before.version,
      };
      setReplayRevision((revision) => revision + 1);
    };
    history.setReplayListener(listener);
    return () => history.setReplayListener(undefined);
  }, [history, readGraphic]);

  const selectGraphicElement = useCallback((elementId: string | null, options?: { readonly additive?: boolean }) => {
    selectionVersion.current += 1;
    pendingImagePicker.current = null;
    history.closeGroup();
    const slideId = selectedSlideId;
    if (!slideId) {
      setSelection(null);
      return;
    }
    setSelection((state) => {
      const base = state?.slideId === slideId ? state : null;
      if (!elementId) return null;
      if (!options?.additive) {
        return { slideId, selectedElementIds: [elementId], primaryElementId: elementId, editingElementId: null };
      }
      const previousIds = base?.selectedElementIds ?? [];
      if (previousIds.includes(elementId)) {
        const ids = previousIds.filter((id) => id !== elementId);
        if (ids.length === 0) return null;
        const primaryElementId = base?.primaryElementId === elementId
          ? ids[ids.length - 1] ?? null
          : base?.primaryElementId && ids.includes(base.primaryElementId)
            ? base.primaryElementId
            : ids[ids.length - 1] ?? null;
        return { slideId, selectedElementIds: ids, primaryElementId, editingElementId: null };
      }
      return {
        slideId,
        selectedElementIds: [...previousIds, elementId],
        primaryElementId: elementId,
        editingElementId: null,
      };
    });
  }, [history, selectedSlideId]);

  const selectGraphicElements = useCallback((elementIds: readonly string[], primaryId?: string | null) => {
    selectionVersion.current += 1;
    pendingImagePicker.current = null;
    history.closeGroup();
    const slideId = selectedSlideId;
    if (!slideId) {
      setSelection(null);
      return;
    }
    const ids = [...new Set(elementIds)];
    if (ids.length === 0) {
      setSelection(null);
      return;
    }
    const primaryElementId = primaryId && ids.includes(primaryId) ? primaryId : ids[ids.length - 1] ?? null;
    setSelection({ slideId, selectedElementIds: ids, primaryElementId, editingElementId: null });
  }, [history, selectedSlideId]);

  const editGraphicElement = useCallback((elementId: string | null, options?: { readonly openProperties?: boolean }) => {
    if (elementId && !writesEnabled) return;
    selectionVersion.current += 1;
    pendingImagePicker.current = null;
    history.closeGroup();
    const slideId = selectedSlideId;
    if (!slideId) return;
    setSelection((state) => {
      const base = state?.slideId === slideId ? state : null;
      if (!elementId) return base ? { ...base, editingElementId: null } : null;
      return { slideId, selectedElementIds: [elementId], primaryElementId: elementId, editingElementId: elementId };
    });
    if (elementId && options?.openProperties !== false) onOpenProperties();
  }, [history, onOpenProperties, selectedSlideId, writesEnabled]);

  const setAlignmentTarget = useCallback((target: contentGraphic.GraphicArrangementTarget) => {
    setAlignmentTargetOverride(target);
  }, []);

  const setMultiSelectMode = useCallback((enabled: boolean) => {
    selectionVersion.current += 1;
    setMultiSelectModeState(enabled);
    history.closeGroup();
    if (enabled) return;
    setSelection((state) => {
      if (!state || state.selectedElementIds.length <= 1) return state;
      const primaryElementId = state.primaryElementId ?? state.selectedElementIds[state.selectedElementIds.length - 1] ?? null;
      return primaryElementId ? {
        ...state,
        selectedElementIds: [primaryElementId],
        primaryElementId,
        editingElementId: null,
      } : null;
    });
  }, [history]);

  const escapeGraphicSelection = useCallback(() => {
    selectionVersion.current += 1;
    pendingImagePicker.current = null;
    history.closeGroup();
    setSelection((state) => {
      if (!state) return null;
      return state.editingElementId ? { ...state, editingElementId: null } : null;
    });
  }, [history]);

  const registerElementCommands = useCallback((slideId: string, commands: GraphicElementCommands) => {
    const registration = { slideId, commands };
    elementCommands.current = registration;
    return () => {
      if (elementCommands.current === registration) elementCommands.current = null;
    };
  }, []);

  const runElementCommand = useCallback((command: ElementCommand) => {
    const registration = elementCommands.current;
    if (!registration || registration.slideId !== selectedSlideRef.current) return;
    registration.commands[command]();
  }, []);

  const selectAllElements = useCallback(() => runElementCommand("selectAll"), [runElementCommand]);
  const duplicateElements = useCallback(() => runElementCommand("duplicate"), [runElementCommand]);
  const deleteElements = useCallback(() => runElementCommand("remove"), [runElementCommand]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || graphicTextEntryTarget(event.target)) return;
      if (graphicModalInputTarget(event.target)) return;
      const target = event.target instanceof Element ? event.target : document.activeElement;
      if (!(target instanceof Element) || !target.closest(
        "[data-graphic-editor-overlay], [data-graphic-workspace], [data-graphic-properties-panel], [data-graphic-object-actions]",
      )) return;
      const key = event.key.toLowerCase();
      if (event.key === "Escape") {
        if (!selectionRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        escapeGraphicSelection();
        return;
      }
      if (event.ctrlKey || event.metaKey) {
        if (event.altKey) return;
        if (key === "a") {
          event.preventDefault();
          selectAllElements();
        } else if (key === "d") {
          event.preventDefault();
          duplicateElements();
        }
        return;
      }
      if ((event.key === "Delete" || event.key === "Backspace") && selectionRef.current) {
        event.preventDefault();
        deleteElements();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteElements, escapeGraphicSelection, selectAllElements, duplicateElements]);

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
    const currentPicker = imagePicker.current;
    if (currentPicker?.elementId === elementId) {
      selectGraphicElement(elementId);
      pendingImagePicker.current = null;
      currentPicker.open();
      return;
    }
    if (!writesEnabled) {
      if (!selectedSlideId) return;
      selectGraphicElement(elementId);
      onOpenProperties();
      pendingImagePicker.current = elementId;
      return;
    }
    editGraphicElement(elementId);
    pendingImagePicker.current = elementId;
  }, [editGraphicElement, onOpenProperties, selectGraphicElement, selectedSlideId, writesEnabled]);

  const context = useMemo<GraphicEditorContextValue>(() => ({
    slideId: selectedSlideId,
    writesEnabled,
    contentWritesEnabled,
    mediaWritesEnabled,
    contentReviewReason,
    selectedElementId: primaryElementId,
    selectedElementIds,
    primaryElementId,
    editingElementId,
    multiSelectMode,
    alignmentTarget,
    setAlignmentTarget,
    magnetismEnabled,
    setMagnetismEnabled,
    selectElement: selectGraphicElement,
    selectElements: selectGraphicElements,
    editElement: editGraphicElement,
    setMultiSelectMode,
    escapeSelection: escapeGraphicSelection,
    selectAllElements,
    duplicateElements,
    deleteElements,
    registerElementCommands,
    trackOperation,
    openProperties: onOpenProperties,
    mediaCapabilities,
    openImagePicker,
    registerImagePicker,
  }), [
    alignmentTarget,
    contentReviewReason,
    contentWritesEnabled,
    deleteElements,
    duplicateElements,
    editGraphicElement,
    editingElementId,
    escapeGraphicSelection,
    magnetismEnabled,
    mediaCapabilities,
    mediaWritesEnabled,
    multiSelectMode,
    onOpenProperties,
    openImagePicker,
    primaryElementId,
    registerElementCommands,
    registerImagePicker,
    selectAllElements,
    selectGraphicElement,
    selectGraphicElements,
    selectedElementIds,
    selectedSlideId,
    setAlignmentTarget,
    setMultiSelectMode,
    trackOperation,
    writesEnabled,
  ]);

  return { context, selectedGraphicElementId: primaryElementId, selectedGraphicElementIds: selectedElementIds };
}
