"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  normalizeSpeakerNote,
  parsePresentationDocumentV1,
  parseSlideData,
  slideDocumentV1Schema,
  t,
  type SlideDocumentV1,
} from "@slide-solution/shared";
import { arrayMove } from "@dnd-kit/sortable";
import type { DragEndEvent } from "@dnd-kit/core";
import { toSlideDraftInputs, useDeckDraft } from "@/lib/deck-draft-context";
import { buildRestoreSlideInput, buildRestoreSlidesInput } from "@/lib/document-v1-adapter";
import { timerTextOf } from "@/lib/deck-draft-store";
import type { CommandEntry, StructuralSlideSnapshot } from "@/lib/editor-commands";
import { trpc } from "@/lib/trpc";
import type { AddSlideInput, DeckSlide } from "./editor-types";

export function useSlideStructure({
  id,
  structureVersion,
  serverSlides,
  draftSlides,
  setSelectedId,
  closeAddModal,
  trackStructural,
  onHistoryChange,
  onSlideAdded,
}: {
  id: string;
  structureVersion: number;
  serverSlides: unknown[];
  draftSlides: DeckSlide[];
  setSelectedId: (id: string | null) => void;
  closeAddModal: () => void;
  trackStructural: <T>(promise: Promise<T>) => Promise<T | null>;
  onHistoryChange: () => void;
  onSlideAdded?: () => void;
}) {
  const utils = trpc.useUtils();
  const { store, snapshot, history } = useDeckDraft();
  const [moveError, setMoveError] = useState<string | null>(null);
  const [orderedIds, setOrderedIds] = useState<string[] | null>(null);
  const structureVersionRef = useRef(structureVersion);
  const suppressSelectRef = useRef(false);

  useEffect(() => {
    structureVersionRef.current = structureVersion;
  }, [structureVersion]);
  useEffect(() => setOrderedIds(null), [serverSlides]);

  const slidesById = useMemo(
    () => new Map(draftSlides.map((slide) => [slide.id, slide] as const)),
    [draftSlides],
  );
  const slides = orderedIds
    ? orderedIds
        .map((slideId) => slidesById.get(slideId))
        .filter((slide): slide is DeckSlide => slide !== undefined)
    : draftSlides;

  const onStructuralConflict = () => {
    void utils.decks.get.invalidate({ id });
    setMoveError(t("editor.structure_conflict"));
  };

  const restoreSlideMutation = trpc.decks.restoreSlide.useMutation();
  const deleteSlidesMutation = trpc.decks.deleteSlides.useMutation({
    onError: (error) => {
      if (error.data?.code === "CONFLICT") onStructuralConflict();
    },
  });
  const restoreSlidesMutation = trpc.decks.restoreSlides.useMutation({
    onError: (error) => {
      if (error.data?.code === "CONFLICT") onStructuralConflict();
    },
  });
  const addSlideMutation = trpc.decks.addSlide.useMutation({
    onSuccess: (created) => {
      structureVersionRef.current = Math.max(
        structureVersionRef.current,
        created.structureVersion,
      );
      closeAddModal();
      setSelectedId(created.id);
      onSlideAdded?.();
    },
    onError: (error) => {
      if (error.data?.code === "CONFLICT") onStructuralConflict();
    },
  });
  const deleteSlideMutation = trpc.decks.deleteSlide.useMutation({
    onSuccess: () => {
      structureVersionRef.current += 1;
    },
    onError: (error) => {
      if (error.data?.code === "CONFLICT") onStructuralConflict();
    },
  });
  const moveSlideMutation = trpc.decks.moveSlide.useMutation({
    onSuccess: () => {
      structureVersionRef.current += 1;
      setMoveError(null);
      void utils.decks.get.invalidate({ id });
    },
    onError: (error) => {
      setOrderedIds(null);
      if (error.data?.code === "CONFLICT") {
        onStructuralConflict();
      } else {
        setMoveError(t("editor.move_error"));
      }
    },
  });

  const rebaseFromServer = async (): Promise<void> => {
    const freshDeck = await utils.decks.get.fetch({ id });
    structureVersionRef.current = freshDeck.structureVersion;
    store.syncFromServer({
      title: freshDeck.title,
      titleVersion: freshDeck.version,
      slides: toSlideDraftInputs(freshDeck.slides),
    });
    await utils.decks.get.invalidate({ id });
  };

  const structuralApplyMove = async (
    slideId: string,
    toIndex: number,
    operationKey: string,
  ): Promise<void> => {
    const fresh = await utils.decks.get.fetch({ id });
    structureVersionRef.current = fresh.structureVersion;
    await moveSlideMutation.mutateAsync({
      deckId: id,
      slideId,
      toIndex,
      structureVersion: fresh.structureVersion,
      operationKey,
    });
    setOrderedIds(null);
    await rebaseFromServer();
  };

  const structuralApplyDelete = async (slideId: string, operationKey: string): Promise<void> => {
    const fresh = await utils.decks.get.fetch({ id });
    structureVersionRef.current = fresh.structureVersion;
    await deleteSlideMutation.mutateAsync({
      deckId: id,
      slideId,
      structureVersion: fresh.structureVersion,
      operationKey,
    });
    store.dropSlide(slideId);
    await rebaseFromServer();
  };

  const structuralApplyRestore = async (
    slideSnapshot: StructuralSlideSnapshot,
    logicalId: string,
    operationKey: string,
  ): Promise<string> => {
    const fresh = await utils.decks.get.fetch({ id });
    const slideDoc = slideDocumentV1Schema.parse({
      id: logicalId,
      data: slideSnapshot.data,
      timerSeconds: slideSnapshot.timerSeconds,
      speakerNotes: normalizeSpeakerNote(slideSnapshot.speakerNotes),
      imageId: slideSnapshot.imageId,
    });
    const doc = parsePresentationDocumentV1({
      schemaVersion: 1,
      id,
      title: store.getSnapshot().title,
      slideOrder: [logicalId],
      slides: { [logicalId]: slideDoc },
    });
    const created = await restoreSlideMutation.mutateAsync(
      buildRestoreSlideInput(doc, logicalId, fresh.structureVersion, slideSnapshot.position, operationKey),
    );
    await rebaseFromServer();
    return created.id;
  };

  const structuralApplyDeleteGroup = async (
    slideIds: string[],
    operationKey: string,
  ): Promise<void> => {
    const fresh = await utils.decks.get.fetch({ id });
    structureVersionRef.current = fresh.structureVersion;
    await deleteSlidesMutation.mutateAsync({
      deckId: id,
      slideIds,
      structureVersion: fresh.structureVersion,
      operationKey,
    });
    for (const slideId of slideIds) store.dropSlide(slideId);
    await rebaseFromServer();
  };

  const structuralApplyRestoreGroup = async (
    members: Array<{ logicalId: string; snapshot: StructuralSlideSnapshot }>,
    operationKey: string,
  ): Promise<string[]> => {
    const fresh = await utils.decks.get.fetch({ id });
    const slidesToRestore: Record<string, SlideDocumentV1> = {};
    const slideOrder: string[] = [];
    for (const member of members) {
      slidesToRestore[member.logicalId] = slideDocumentV1Schema.parse({
        id: member.logicalId,
        data: member.snapshot.data,
        timerSeconds: member.snapshot.timerSeconds,
        speakerNotes: normalizeSpeakerNote(member.snapshot.speakerNotes),
        imageId: member.snapshot.imageId,
      });
      slideOrder.push(member.logicalId);
    }
    const doc = parsePresentationDocumentV1({
      schemaVersion: 1,
      id,
      title: store.getSnapshot().title,
      slideOrder,
      slides: slidesToRestore,
    });
    const positions = Object.fromEntries(
      members.map((member) => [member.logicalId, member.snapshot.position]),
    );
    const result = await restoreSlidesMutation.mutateAsync(
      buildRestoreSlidesInput(doc, slideOrder, fresh.structureVersion, positions, operationKey),
    );
    structureVersionRef.current = Math.max(
      structureVersionRef.current,
      result.structureVersion,
    );
    await rebaseFromServer();
    for (const [index, member] of members.entries()) {
      const newId = result.createdSlideIds[index];
      if (newId && member.snapshot.invalidDraft) {
        store.restoreLocalDraft(newId, member.snapshot.invalidDraft);
      }
    }
    return result.createdSlideIds;
  };

  useEffect(() => {
    history.extendApplier({
      applyMove: structuralApplyMove,
      applyDelete: structuralApplyDelete,
      applyRestore: structuralApplyRestore,
    });
  });

  const buildMoveEntry = (slideId: string, fromIndex: number, toIndex: number): CommandEntry => {
    let pendingUndoKey: string | null = null;
    let pendingRedoKey: string | null = null;
    return {
      entityId: slideId,
      groupKey: `move:${slideId}`,
      labelKey: "editor.action_move_slide",
      afterValue: toIndex,
      undo: async () => {
        pendingUndoKey ??= crypto.randomUUID();
        await structuralApplyMove(history.resolveEntity(slideId), fromIndex, pendingUndoKey);
        pendingUndoKey = null;
      },
      redo: async () => {
        pendingRedoKey ??= crypto.randomUUID();
        await structuralApplyMove(history.resolveEntity(slideId), toIndex, pendingRedoKey);
        pendingRedoKey = null;
      },
      merge: () => null,
    };
  };

  const buildDeleteEntry = (slideId: string, slideSnapshot: StructuralSlideSnapshot): CommandEntry => {
    let pendingRestoreKey: string | null = null;
    let pendingDeleteKey: string | null = null;
    return {
      entityId: slideId,
      groupKey: `delete:${slideId}`,
      labelKey: "editor.action_delete_slide",
      afterValue: null,
      undo: async () => {
        pendingRestoreKey ??= crypto.randomUUID();
        const currentId = history.resolveEntity(slideId);
        const newId = await structuralApplyRestore(slideSnapshot, currentId, pendingRestoreKey);
        pendingRestoreKey = null;
        history.remapEntity(currentId, newId);
        if (slideSnapshot.invalidDraft) store.restoreLocalDraft(newId, slideSnapshot.invalidDraft);
        setSelectedId(newId);
      },
      redo: async () => {
        pendingDeleteKey ??= crypto.randomUUID();
        await structuralApplyDelete(history.resolveEntity(slideId), pendingDeleteKey);
        pendingDeleteKey = null;
      },
      merge: () => null,
    };
  };

  const buildAddEntry = (created: {
    id: string;
    createdSlideIds: string[];
    createdSlides: Array<{
      id: string;
      type: string;
      data: unknown;
      timerSeconds: number | null;
      speakerNotes: string | null;
      imageId: string | null;
      position: number;
    }>;
  }): CommandEntry => {
    const members = created.createdSlides.map((row) => {
      const data = parseSlideData(row.data);
      return {
        logicalId: row.id,
        snapshot: {
          type: row.type,
          data,
          timerSeconds: row.timerSeconds,
          timerText: timerTextOf(data, row.timerSeconds),
          speakerNotes: row.speakerNotes,
          imageId: row.imageId ?? null,
          position: row.position,
        } satisfies StructuralSlideSnapshot,
      };
    });
    let pendingDeleteKey: string | null = null;
    let pendingRestoreKey: string | null = null;
    return {
      entityId: created.id,
      entityIds: created.createdSlideIds,
      groupKey: `add:${created.id}`,
      labelKey: "editor.action_add_slide",
      afterValue: created.id,
      undo: async () => {
        pendingDeleteKey ??= crypto.randomUUID();
        const ids = members.map((member) => history.resolveEntity(member.logicalId));
        await structuralApplyDeleteGroup(ids, pendingDeleteKey);
        pendingDeleteKey = null;
      },
      redo: async () => {
        pendingRestoreKey ??= crypto.randomUUID();
        const resolved = members.map((member) => ({
          logicalId: history.resolveEntity(member.logicalId),
          snapshot: member.snapshot,
        }));
        const newIds = await structuralApplyRestoreGroup(resolved, pendingRestoreKey);
        pendingRestoreKey = null;
        for (const [index, member] of resolved.entries()) {
          const newId = newIds[index];
          if (newId) history.remapEntity(member.logicalId, newId);
        }
        const mainNewId = newIds[0];
        if (mainNewId) setSelectedId(mainNewId);
      },
      merge: () => null,
    };
  };

  const captureStructuralSnapshot = (slideId: string): StructuralSlideSnapshot | null => {
    const draft = store.getSnapshot().slides[slideId];
    if (!draft) return null;
    const index = slides.findIndex((slide) => slide.id === slideId);
    const sourceData = draft.lastValidData;
    const sourceImageId = draft.imageId;
    const structuralSnapshot: StructuralSlideSnapshot = {
      type: sourceData.type,
      data: sourceData,
      timerSeconds: draft.lastValidTimerSeconds,
      timerText: draft.lastValidTimerText,
      speakerNotes: draft.lastValidSpeakerNotes,
      imageId: sourceImageId,
      position: index >= 0 ? index : 0,
    };
    if (!draft.valid || !draft.noteValid) {
      structuralSnapshot.invalidDraft = {
        data: draft.data,
        timerSeconds: draft.timerSeconds,
        timerText: draft.timerText,
        valid: draft.valid,
        speakerNotes: draft.speakerNotes,
        noteValid: draft.noteValid,
      };
    }
    return structuralSnapshot;
  };

  const addSlide = {
    ...addSlideMutation,
    mutate: (
      value: AddSlideInput,
      opts?: { onSuccess?: (created: { id: string }) => void },
    ) => {
      if (history.busy) return;
      void trackStructural(
        (async () => {
          const created = await addSlideMutation.mutateAsync(
            {
              ...value,
              structureVersion: structureVersionRef.current,
              operationKey: crypto.randomUUID(),
            },
            opts,
          );
          await rebaseFromServer();
          return created;
        })(),
      ).then((created) => {
        if (!created) return;
        history.record(buildAddEntry(created));
        onHistoryChange();
      });
    },
  };

  const deleteSlide = {
    ...deleteSlideMutation,
    mutate: (value: { deckId: string; slideId: string }, opts?: Parameters<typeof deleteSlideMutation.mutate>[1]) => {
      if (history.busy) return;
      const structuralSnapshot = captureStructuralSnapshot(value.slideId);
      void trackStructural(
        deleteSlideMutation.mutateAsync(
          { ...value, structureVersion: structureVersionRef.current, operationKey: crypto.randomUUID() },
          opts,
        ),
      ).then((deleted) => {
        if (!deleted || !structuralSnapshot) return;
        history.record(buildDeleteEntry(value.slideId, structuralSnapshot));
        onHistoryChange();
      });
    },
  };

  const moveSlide = {
    ...moveSlideMutation,
    mutate: (value: { deckId: string; slideId: string; toIndex: number }) => {
      if (history.busy) return;
      const fromIndex = slides.findIndex((slide) => slide.id === value.slideId);
      void trackStructural(
        moveSlideMutation.mutateAsync({
          ...value,
          structureVersion: structureVersionRef.current,
          operationKey: crypto.randomUUID(),
        }),
      ).then((moved) => {
        if (!moved || fromIndex < 0 || fromIndex === value.toIndex) return;
        history.record(buildMoveEntry(value.slideId, fromIndex, value.toIndex));
        onHistoryChange();
      });
    },
  };

  const onSlidesDragEnd = (event: DragEndEvent) => {
    suppressSelectRef.current = true;
    setTimeout(() => {
      suppressSelectRef.current = false;
    }, 100);
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = slides.findIndex((slide) => slide.id === active.id);
    const to = slides.findIndex((slide) => slide.id === over.id);
    if (from < 0 || to < 0) return;
    setOrderedIds(arrayMove(slides.map((slide) => slide.id), from, to));
    moveSlide.mutate({ deckId: id, slideId: String(active.id), toIndex: to });
  };

  const onDeleteSlide = (slide: DeckSlide) => {
    const draft = snapshot.slides[slide.id];
    const hasUnsaved = draft ? draft.dataDirty || draft.noteDirty : false;
    if (hasUnsaved && !window.confirm(t("editor.confirm_delete_draft"))) return;
    deleteSlide.mutate(
      { deckId: id, slideId: slide.id },
      {
        onSuccess: () => {
          const index = slides.findIndex((item) => item.id === slide.id);
          const remaining = slides.filter((item) => item.id !== slide.id);
          store.dropSlide(slide.id);
          setSelectedId(remaining[Math.min(index, remaining.length - 1)]?.id ?? null);
          void utils.decks.get.invalidate({ id });
        },
      },
    );
  };

  return {
    structureVersionRef,
    suppressSelectRef,
    slides,
    slidesById,
    moveError,
    addSlide,
    moveSlide,
    onSlidesDragEnd,
    onDeleteSlide,
  };
}
