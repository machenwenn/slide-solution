"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { APP_NAME, contentLaunchError, currentGraphic, normalizeSpeakerNote, parsePresentationDocumentV1, parseSlideData, slideDocumentV1Schema, slideTypeName, t, type contentGraphic, type SlideDocumentV1 } from "@slide-solution/shared";
import { GraphicEditorContext, graphicRoleName } from "@/lib/graphic-editor-context";
import { measureGraphicOverflow } from "@/lib/graphic-overflow";
import { SlideTypeIcon } from "@/components/slides/icons";
import { EditorHeader } from "@/components/editor/editor-header";
import { SpeakerNotesEditor } from "@/components/editor/speaker-notes-editor";
import { SlideStage } from "@/components/editor/slide-stage";
import { AddSlideModal } from "@/components/editor/add-slide-modal";
import { ExitDialog } from "@/components/editor/exit-dialog";
import { SlideDetails } from "@/components/editor/slide-details";
import { SlideEditor, StageProjection } from "@/components/editor/slide-renderer";
import { SlideNavList } from "@/components/editor/slide-nav-list";
import { useMediaQuery } from "@/components/editor/use-media-query";
import type { AddSlideInput, DeckSlide, MobileView } from "@/components/editor/editor-types";
import { DeckDraftProvider, toSlideDraftInputs, useDeckDraft } from "@/lib/deck-draft-context";
import { buildRestoreSlideInput, buildRestoreSlidesInput } from "@/lib/document-v1-adapter";
import { EffectiveSlideMerge } from "@/lib/effective-slides";
import { TITLE_KEY, timerTextOf } from "@/lib/deck-draft-store";
import {
  type CommandEntry,
  type CommandLabelKey,
  type StructuralSlideSnapshot,
} from "@/lib/editor-commands";
import { trpc } from "@/lib/trpc";
import { arrayMove } from "@dnd-kit/sortable";
import type { DragEndEvent } from "@dnd-kit/core";
import { Button, useLocale } from "@slide-solution/ui";

export default function DeckEditor({ id, userLabel }: { id: string; userLabel: string }) {
  useLocale();
  const deckQuery = trpc.decks.get.useQuery({ id });
  const serverDeck = deckQuery.data;
  // Stable identity unless the query data actually changes: the provider
  // re-bases the draft store from this object (dirty drafts are preserved).
  const draftDeck = useMemo(
    () =>
      serverDeck
        ? {
            title: serverDeck.title,
            version: serverDeck.version,
            slides: toSlideDraftInputs(serverDeck.slides),
          }
        : null,
    [serverDeck],
  );

  if (deckQuery.error) {
    return (
      <main className="min-h-screen bg-canvas p-8 text-ink">
        <p className="text-danger">{deckQuery.error.message || t("decks.not_found")}</p>
        <p className="mt-2">
          <Link href="/presentations" className="text-primary underline underline-offset-2">
            {t("decks.back")}
          </Link>
        </p>
      </main>
    );
  }
  if (deckQuery.isLoading || !draftDeck || !serverDeck) {
    return <main className="min-h-screen bg-canvas p-8 text-ink">{t("editor.loading_deck")}</main>;
  }

  return (
    <DeckDraftProvider key={id} deckId={id} deck={draftDeck} graphicWritesEnabled={serverDeck.graphicWritesEnabled}>
      <DeckEditorInner id={id} userLabel={userLabel} serverDeck={serverDeck} />
    </DeckDraftProvider>
  );
}

function DeckEditorInner({
  id,
  userLabel,
  serverDeck,
}: {
  id: string;
  userLabel: string;
  serverDeck: {
    title: string;
    version: number;
    structureVersion: number;
    graphicWritesEnabled: boolean;
    slides: unknown[];
  };
}) {
  useLocale();
  const router = useRouter();
  const utils = trpc.useUtils();
  const { store, snapshot, history } = useDeckDraft();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [graphicSelection, setGraphicSelection] = useState<{ slideId: string; elementId: string } | null>(null);
  const [graphicEditing, setGraphicEditing] = useState<{ slideId: string; elementId: string } | null>(null);
  const [graphicOverflow, setGraphicOverflow] = useState<Record<string, readonly string[]>>({});
  const [graphicFocalPreview, setGraphicFocalPreview] = useState<{
    slideId: string;
    elementId: string;
    point: contentGraphic.GraphicPoint;
  } | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showExitDialog, setShowExitDialog] = useState(false);
  // Responsive workspace (spec §9): one active view below 900px, slides
  // drawer between 900 and 1199px, three columns from 1200px up.
  const [mobileView, setMobileView] = useState<MobileView>("preview");
  const lastWorkViewRef = useRef<Exclude<MobileView, "slides">>("preview");
  const [slidesDrawerOpen, setSlidesDrawerOpen] = useState(false);
  const drawerTriggerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const isWide = useMediaQuery("(min-width: 1200px)");
  const isMedium = useMediaQuery("(min-width: 900px)");
  const [presenting, setPresenting] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [historyNotice, setHistoryNotice] = useState<string | null>(null);
  // Screen-reader announcement of the last undo/redo (polite, one per
  // action — never per keystroke).
  const [historyAnnouncement, setHistoryAnnouncement] = useState("");
  // The history is a mutable object outside React: this tick re-renders the
  // header after the structural records and the undo/redo replays (content
  // records already re-render through the store snapshot).
  const [, forceHistoryRender] = useReducer((v: number) => v + 1, 0);
  // Shortcut modifier label for the tooltips (⌘ on Apple platforms).
  const [modKeyLabel, setModKeyLabel] = useState("Ctrl");
  useEffect(() => {
    if (/Mac|iPhone|iPad|iPod/.test(navigator.userAgent)) setModKeyLabel("⌘");
  }, []);
  // Set when a drag ends: the click that follows a pointer drop must not
  // select the row (distinguishing click from drag).
  const suppressSelectRef = useRef(false);
  const launchingRef = useRef(false);
  const historyActionQueueRef = useRef<Promise<void>>(Promise.resolve());
  const historyActionPendingRef = useRef(0);
  const mobileViews: readonly { id: MobileView; label: string }[] = [
    { id: "slides", label: t("editor.view_slides") },
    { id: "preview", label: t("editor.view_preview") },
    { id: "edit", label: t("editor.view_edit") },
    { id: "notes", label: t("editor.view_notes") },
  ];
  const hasProblem = (slideId: string) => {
    const status = snapshot.slides[slideId]?.status;
    return status === "error" || status === "conflict" || status === "invalid";
  };
  // Focus management for the add-slide modal (WCAG 2.2): move focus into the
  // dialog on open, restore it to the trigger on close.
  const addSlideTriggerRef = useRef<HTMLButtonElement>(null);
  const addModalRef = useRef<HTMLDivElement>(null);

  const serverSlides = serverDeck.slides as DeckSlide[];
  // Server slides indexed by id: the merge is O(n) instead of a repeated
  // find per slide and per keystroke (spec commit 8 — decks of 100 and 500
  // slides stay responsive).
  const serverById = useMemo(
    () => new Map(serverSlides.map((s) => [s.id, s] as const)),
    [serverSlides],
  );
  // Effective slides: server fields merged with the local drafts, so the
  // preview and the forms reflect typing immediately without waiting for
  // the database. The merge is a pure class (one per editor, like the store
  // and the history) that preserves the object identity of unmodified
  // slides: a keystroke in one slide re-creates only that row.
  const [slideMerge] = useState(() => new EffectiveSlideMerge());
  const draftSlides = useMemo(
    () => slideMerge.compute(snapshot.order, snapshot.slides, serverById),
    [slideMerge, snapshot.order, snapshot.slides, serverById],
  );

  // Structure concurrency token: re-synced from the server data and
  // optimistically incremented after each successful structural operation so
  // rapid consecutive operations do not conflict with themselves. A CONFLICT
  // response resyncs from a fresh fetch (another tab changed the structure).
  const structureVersionRef = useRef(serverDeck.structureVersion);
  useEffect(() => {
    structureVersionRef.current = serverDeck.structureVersion;
  }, [serverDeck.structureVersion]);
  const onStructuralConflict = () => {
    void utils.decks.get.invalidate({ id });
    setMoveError(t("editor.structure_conflict"));
  };

  const [orderedIds, setOrderedIds] = useState<string[] | null>(null);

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
    // Close only on success: on error the dialog stays open (position kept)
    // so the host can retry; double clicks are blocked while pending.
    onSuccess: (created) => {
      // The response carries the CONFIRMED structure version (spec commit 6);
      // a replayed response may carry an older one, hence the max.
      structureVersionRef.current = Math.max(
        structureVersionRef.current,
        created.structureVersion,
      );
      setShowAddModal(false);
      // Select the created slide (for quiz types this is the question, not
      // the automatic leaderboard) and let the list scroll it into view.
      setSelectedId(created.id);
      void utils.decks.get.invalidate({ id });
    },
    onError: (error) => {
      if (error.data?.code === "CONFLICT") onStructuralConflict();
    },
  });
  // The modal only knows { id, type }; the structure token is injected here.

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
    // Roll back the optimistic local order on failure (server order wins)
    // and announce the error.
    onError: (error) => {
      setOrderedIds(null);
      if (error.data?.code === "CONFLICT") {
        onStructuralConflict();
      } else {
        setMoveError(t("editor.move_error"));
      }
    },
  });

  const createSession = trpc.sessions.create.useMutation();

  // Global tracking of in-flight structural operations (add, delete, move by
  // buttons and drag): "Present" and the back navigation wait for all of
  // them — including created identifiers — before flushing and launching.
  // Resolves with the operation's value on success, null on failure.
  const pendingStructuralRef = useRef<Set<Promise<unknown>>>(new Set());
  const trackStructural = useCallback(<T,>(p: Promise<T>): Promise<T | null> => {
    // A structural command closes the typing group.
    history.closeGroup();
    const tracked = p.then(
      (value) => value,
      () => null,
    );
    pendingStructuralRef.current.add(tracked);
    void tracked.finally(() => {
      pendingStructuralRef.current.delete(tracked);
    });
    return tracked;
  }, [history]);
  const waitForStructuralOps = async () => {
    while (pendingStructuralRef.current.size > 0) {
      await Promise.all([...pendingStructuralRef.current]);
    }
  };

  // IME composition: "Present" waits for the end of an ongoing composition
  // (e.g. Chinese input) so the validated text is the committed one.
  const composingRef = useRef(false);
  const compositionEndRef = useRef<(() => void) | null>(null);
  const waitForCompositionEnd = () => {
    if (!composingRef.current) return Promise.resolve();
    return new Promise<void>((resolve) => {
      compositionEndRef.current = resolve;
    });
  };

  // Structural applier for undo/redo: server round-trips with a fresh
  // structure token, then a resync. A restore returns the NEW server identity
  // so the history can remap the logical entity.
  // Re-base the store on the server truth after a structural mutation, so a
  // COMPLETED replay leaves the document consistent (order, identities,
  // slide count) before Present/Back read it (spec commit 4: re-read the
  // document after waiting). The launch itself keeps the server-side
  // stale-revision refusal: no forced re-read at launch time.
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
    snapshot: StructuralSlideSnapshot,
    logicalId: string,
    operationKey: string,
  ): Promise<string> => {
    const fresh = await utils.decks.get.fetch({ id });
    // The restoration traverses the V1 contract: the captured business
    // content is validated as a slide document and the mutation input is
    // constructed by the adapter — position re-inserted explicitly, stable
    // media reference preserved. Invalid captured content refuses here
    // (the replay fails and the command stays available) instead of being
    // sent to the server.
    const slideDoc = slideDocumentV1Schema.parse({
      id: logicalId,
      data: snapshot.data,
      timerSeconds: snapshot.timerSeconds,
      speakerNotes: normalizeSpeakerNote(snapshot.speakerNotes),
      imageId: snapshot.imageId,
    });
    const doc = parsePresentationDocumentV1({
      schemaVersion: 1,
      id,
      title: store.getSnapshot().title,
      slideOrder: [logicalId],
      slides: { [logicalId]: slideDoc },
    });
    const created = await restoreSlideMutation.mutateAsync(
      buildRestoreSlideInput(doc, logicalId, fresh.structureVersion, snapshot.position, operationKey),
    );
    await rebaseFromServer();
    return created.id;
  };
  /** Group delete (spec commit 6): undo of an add removes EXACTLY the objects
   *  that action created, in one server transaction. */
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
  /** Group restore (spec commit 6): redo of an add re-creates the members
   *  TOGETHER at their expected positions, through the V1 contract, with no
   *  automatic insertion. Resolves with the new server identities in member
   *  order; recovered invalid drafts are re-applied locally (visible and
   *  correctable) — invalid data is never sent to the server. */
  const structuralApplyRestoreGroup = async (
    members: Array<{ logicalId: string; snapshot: StructuralSlideSnapshot }>,
    operationKey: string,
  ): Promise<string[]> => {
    const fresh = await utils.decks.get.fetch({ id });
    const slides: Record<string, SlideDocumentV1> = {};
    const slideOrder: string[] = [];
    for (const member of members) {
      slides[member.logicalId] = slideDocumentV1Schema.parse({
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
      slides,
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
    for (const [i, member] of members.entries()) {
      const newId = result.createdSlideIds[i];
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
  // A failed replay keeps its entry (retry stays possible) and announces
  // the problem instead of failing silently (spec commit 4).
  useEffect(() => {
    history.setReplayErrorHandler(() => setHistoryNotice(t("editor.replay_failed")));
    return () => history.setReplayErrorHandler(undefined);
  }, [history]);

  // Structural command entries. A completed drag or button move produces ONE
  // entry at drop; a cancelled or unchanged gesture produces none (the
  // mutation is never fired). Entries resolve the entity through the history's
  // identity map, so a restored slide keeps its prior commands.
  // Idempotency keys (spec commit 5): each execution of an entry generates
  // its key; a retry of a FAILED send reuses the same key (a response lost
  // after the commit replays instead of duplicating the effect), and the next
  // execution after a success generates a fresh one (a restored slide gets a
  // new identity, so the previous key's result is already consumed).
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
  const buildDeleteEntry = (slideId: string, snapshot: StructuralSlideSnapshot): CommandEntry => {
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
        const newId = await structuralApplyRestore(snapshot, currentId, pendingRestoreKey);
        pendingRestoreKey = null;
        // The restored slide gets a new server identity: remap the CURRENT
        // identity so the chain stays resolvable (A → B → C) for this entry's
        // redo and all prior commands.
        history.remapEntity(currentId, newId);
        // A captured invalid draft comes back visible and correctable (spec
        // commit 6): the restore only sent the last valid representation.
        if (snapshot.invalidDraft) store.restoreLocalDraft(newId, snapshot.invalidDraft);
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
  // One user action = ONE history entry covering everything the action
  // created (spec commit 6): a scored quiz and its automatic leaderboard form
  // a single group. The group link comes from the creation result — never
  // from proximity or type alone — so a pre-existing or manually added
  // leaderboard stays independent.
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
        // Undo deletes EXACTLY the objects this action created.
        const ids = members.map((member) => history.resolveEntity(member.logicalId));
        await structuralApplyDeleteGroup(ids, pendingDeleteKey);
        pendingDeleteKey = null;
      },
      redo: async () => {
        pendingRestoreKey ??= crypto.randomUUID();
        // Redo restores the members TOGETHER, once, at their expected
        // positions, and remaps EVERY identity.
        const resolved = members.map((member) => ({
          logicalId: history.resolveEntity(member.logicalId),
          snapshot: member.snapshot,
        }));
        const newIds = await structuralApplyRestoreGroup(resolved, pendingRestoreKey);
        pendingRestoreKey = null;
        for (const [i, member] of resolved.entries()) {
          const newId = newIds[i];
          if (newId) history.remapEntity(member.logicalId, newId);
        }
        const mainNewId = newIds[0];
        if (mainNewId) setSelectedId(mainNewId);
      },
      merge: () => null,
    };
  };

  // Captures the full business content of a slide for structural commands
  // (spec commit 6): the LAST VALID representation is what a restoration may
  // send; a momentarily invalid raw draft is preserved separately so it comes
  // back visible and correctable instead of being silently lost.
  const captureStructuralSnapshot = (slideId: string): StructuralSlideSnapshot | null => {
    const draft = store.getSnapshot().slides[slideId];
    if (!draft) return null;
    const index = slides.findIndex((s) => s.id === slideId);
    const snapshot: StructuralSlideSnapshot = {
      type: draft.lastValidData.type,
      data: draft.lastValidData,
      timerSeconds: draft.lastValidTimerSeconds,
      timerText: draft.lastValidTimerText,
      speakerNotes: draft.lastValidSpeakerNotes,
      imageId: draft.imageId,
      position: index >= 0 ? index : 0,
    };
    if (!draft.valid || !draft.noteValid) {
      snapshot.invalidDraft = {
        data: draft.data,
        timerSeconds: draft.timerSeconds,
        timerText: draft.timerText,
        valid: draft.valid,
        speakerNotes: draft.speakerNotes,
        noteValid: draft.noteValid,
      };
    }
    return snapshot;
  };

  const addSlide = {
    ...addSlideMutation,
    mutate: (
      v: AddSlideInput,
      opts?: { onSuccess?: (created: { id: string }) => void },
    ) => {
      // Structural mutations are locked while a replay is in flight (spec
      // commit 4); normal typing is never blocked.
      if (history.busy) return;
      void trackStructural(
        addSlideMutation.mutateAsync(
          {
            ...v,
            structureVersion: structureVersionRef.current,
            operationKey: crypto.randomUUID(),
          },
          opts,
        ),
      ).then((created) => {
        // Record the add command only on success (a rejected op records
        // nothing); the complete creation result carries every created row
        // with its full default content (spec commit 6).
        if (!created) return;
        history.record(buildAddEntry(created));
        forceHistoryRender();
      });
    },
  };
  const deleteSlide = {
    ...deleteSlideMutation,
    mutate: (v: { deckId: string; slideId: string }, opts?: Parameters<typeof deleteSlideMutation.mutate>[1]) => {
      if (history.busy) return;
      // Capture the full content BEFORE the deletion so undo can restore it.
      const snapshot = captureStructuralSnapshot(v.slideId);
      void trackStructural(
        deleteSlideMutation.mutateAsync(
          { ...v, structureVersion: structureVersionRef.current, operationKey: crypto.randomUUID() },
          opts,
        ),
      ).then((deleted) => {
        if (!deleted || !snapshot) return;
        history.record(buildDeleteEntry(v.slideId, snapshot));
        forceHistoryRender();
      });
    },
  };
  const moveSlide = {
    ...moveSlideMutation,
    mutate: (v: { deckId: string; slideId: string; toIndex: number }) => {
      if (history.busy) return;
      const fromIndex = slides.findIndex((s) => s.id === v.slideId);
      void trackStructural(
        moveSlideMutation.mutateAsync({
          ...v,
          structureVersion: structureVersionRef.current,
          operationKey: crypto.randomUUID(),
        }),
      ).then((moved) => {
        // One command per completed move; a no-change gesture records none.
        if (!moved || fromIndex < 0 || fromIndex === v.toIndex) return;
        history.record(buildMoveEntry(v.slideId, fromIndex, v.toIndex));
        forceHistoryRender();
      });
    },
  };
  // Optimistic display order while a drag is in flight / awaiting the server.
  // Reset the optimistic order whenever the server data changes (must stay
  // above the early returns: hooks run unconditionally).
  useEffect(() => setOrderedIds(null), [serverDeck.slides]);

  // Index the effective slides by id: the optimistic order and the
  // selection resolve through the map instead of a repeated find.
  const slidesById = useMemo(
    () => new Map(draftSlides.map((s) => [s.id, s] as const)),
    [draftSlides],
  );
  const slides = orderedIds
    ? orderedIds
        .map((sid) => slidesById.get(sid))
        .filter((s): s is DeckSlide => s !== undefined)
    : draftSlides;
  const selected = (selectedId ? slidesById.get(selectedId) : undefined) ?? slides[0] ?? null;
  const selectedSlideId = selected?.id ?? null;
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
  const openGraphicProperties = useCallback(() => {
    setMobileView("edit");
    lastWorkViewRef.current = "edit";
  }, []);
  const selectGraphicElement = useCallback((elementId: string | null) => {
    if (elementId && !serverDeck.graphicWritesEnabled) return;
    setGraphicSelection(elementId && selectedSlideId ? { slideId: selectedSlideId, elementId } : null);
    setGraphicEditing(null);
    setGraphicFocalPreview(null);
    history.closeGroup();
  }, [history, selectedSlideId, serverDeck.graphicWritesEnabled]);
  const editGraphicElement = useCallback((elementId: string | null) => {
    if (elementId && !serverDeck.graphicWritesEnabled) return;
    setGraphicEditing(elementId && selectedSlideId ? { slideId: selectedSlideId, elementId } : null);
    if (elementId && selectedSlideId) {
      setGraphicSelection({ slideId: selectedSlideId, elementId });
      openGraphicProperties();
    }
    setGraphicFocalPreview(null);
    history.closeGroup();
  }, [history, openGraphicProperties, selectedSlideId, serverDeck.graphicWritesEnabled]);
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
  const graphicEditorContext = useMemo(() => ({
    slideId: selectedSlideId,
    writesEnabled: serverDeck.graphicWritesEnabled,
    selectedElementId: selectedGraphicElementId,
    editingElementId: selectedGraphicEditingId,
    overflowIds: selectedSlideId ? graphicOverflow[selectedSlideId] ?? [] : [],
    focalPreview: selectedGraphicFocalPreview,
    selectElement: selectGraphicElement,
    editElement: editGraphicElement,
    setOverflowIds: setCurrentGraphicOverflow,
    previewFocal: previewGraphicFocal,
    trackOperation: trackStructural,
    openProperties: openGraphicProperties,
  }), [
    editGraphicElement,
    graphicOverflow,
    openGraphicProperties,
    previewGraphicFocal,
    selectedGraphicEditingId,
    selectedGraphicElementId,
    selectedGraphicFocalPreview,
    selectedSlideId,
    selectGraphicElement,
    serverDeck.graphicWritesEnabled,
    setCurrentGraphicOverflow,
    trackStructural,
  ]);

  // Changing the selection flushes the valid pending changes of the previous
  // slide; navigation itself is immediate and the draft stays keyed by ID.
  const selectSlide = (slideId: string) => {
    if (suppressSelectRef.current) return;
    if (selectedId && selectedId !== slideId) void store.flushSlide(selectedId);
    // Changing slide closes the typing group: the next keystroke starts a
    // new history entry.
    history.closeGroup();
    setGraphicFocalPreview(null);
    setSelectedId(slideId);
    if (mobileView === "slides") setMobileView(lastWorkViewRef.current);
    setSlidesDrawerOpen(false);
  };

  // Individual slide drag&drop in the sidebar (in addition to up/down buttons).
  const onSlidesDragEnd = (e: DragEndEvent) => {
    suppressSelectRef.current = true;
    setTimeout(() => {
      suppressSelectRef.current = false;
    }, 100);
    const { active, over } = e;
    // A drop without change triggers no mutation.
    if (!over || active.id === over.id) return;
    const from = slides.findIndex((s) => s.id === active.id);
    const to = slides.findIndex((s) => s.id === over.id);
    if (from < 0 || to < 0) return;
    setOrderedIds(arrayMove(slides.map((s) => s.id), from, to));
    moveSlide.mutate({ deckId: id, slideId: String(active.id), toIndex: to });
    // Selection is preserved: selectedId is untouched by the reorder.
  };

  // Deleting the active slide selects the next one (or the previous). A slide
  // with an unconfirmed draft requires an explicit confirmation; its delayed
  // writes are cancelled via dropSlide. A failed deletion keeps the draft.
  const onDeleteSlide = (slide: DeckSlide) => {
    const draft = snapshot.slides[slide.id];
    const hasUnsaved = draft ? draft.dataDirty || draft.noteDirty : false;
    if (hasUnsaved && !window.confirm(t("editor.confirm_delete_draft"))) return;
    deleteSlide.mutate(
      { deckId: id, slideId: slide.id },
      {
        onSuccess: () => {
          const index = slides.findIndex((s) => s.id === slide.id);
          const remaining = slides.filter((s) => s.id !== slide.id);
          store.dropSlide(slide.id);
          setSelectedId(remaining[Math.min(index, remaining.length - 1)]?.id ?? null);
          void utils.decks.get.invalidate({ id });
        },
      },
    );
  };

  // Focus the row of a slide (used to conduct the host to the entity that
  // blocks a launch).
  const focusSlideRow = (slideId: string) => {
    setTimeout(() => {
      document.querySelector<HTMLElement>(`[data-slide-row="${slideId}"]`)?.focus();
    }, 0);
  };

  // Undo/redo (header buttons and keyboard shortcuts): exactly one history
  // step per activation. After the replay the selection follows the entity
  // concerned — a restored slide resolves to its NEW server identity through
  // the history's identity map — and screen readers get a polite
  // announcement of the action undone/redone.
  const announceHistory = (actionKey: "editor.undo" | "editor.redo", labelKey: CommandLabelKey | null) => {
    setHistoryAnnouncement(labelKey ? `${t(actionKey)} — ${t(labelKey)}` : t(actionKey));
  };
  const followEntry = (entry: CommandEntry) => {
    if (entry.entityId === TITLE_KEY) {
      document.getElementById("deck-title-input")?.focus();
      return;
    }
    const resolved = history.resolveEntity(entry.entityId);
    // A redone deletion leaves no slide to select.
    if (!store.getSnapshot().slides[resolved]) return;
    selectSlide(resolved);
    focusSlideRow(resolved);
  };
  const queueHistoryAction = (action: () => Promise<void>): Promise<void> => {
    historyActionPendingRef.current += 1;
    const run = historyActionQueueRef.current.then(action, action);
    historyActionQueueRef.current = run.then(() => undefined, () => undefined).finally(() => {
      historyActionPendingRef.current -= 1;
    });
    return run;
  };
  const onUndo = () => queueHistoryAction(async () => {
    await history.waitForIdle();
    const entry = await history.undo();
    forceHistoryRender();
    if (!entry) return;
    announceHistory("editor.undo", entry.labelKey);
    followEntry(entry);
  });
  const onRedo = () => queueHistoryAction(async () => {
    await history.waitForIdle();
    const entry = await history.redo();
    forceHistoryRender();
    if (!entry) return;
    announceHistory("editor.redo", entry.labelKey);
    followEntry(entry);
  });
  const undoTooltip = `${t("editor.undo")} (${modKeyLabel}+Z)${
    history.undoLabelKey ? ` — ${t(history.undoLabelKey)}` : ""
  }`;
  const redoTooltip = `${t("editor.redo")} (${modKeyLabel}+Shift+Z)${
    history.redoLabelKey ? ` — ${t(history.redoLabelKey)}` : ""
  }`;

  // Global editor shortcuts: Ctrl/Cmd+Z (undo), Ctrl/Cmd+Shift+Z and
  // Ctrl/Cmd+Y (redo) — exactly one step per press. Listened on the window
  // (not the container) so the shortcut still works when focus left the
  // editor, e.g. after deleting the last slide. Ignored during IME
  // composition, on key repeat, while a launch is in flight, and while a
  // modal is open (the dialog keeps its own keyboard semantics). Re-bound
  // after every render so the closures always see the current state.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || composingRef.current) return;
      if (showAddModal || showExitDialog || presenting) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        void onUndo();
      } else if ((key === "z" && e.shiftKey) || key === "y") {
        e.preventDefault();
        void onRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  // "Present": wait for the IME composition end, for every in-flight
  // structural operation (add, delete, move — buttons and drag) and for all
  // saves, validate every draft, then create exactly one session from the
  // validated revision. The server re-verifies the expected versions under
  // row locks in the same transaction as the snapshot, so a concurrent tab
  // cannot launch unexpected content. On any problem no session is created
  // and the editor conducts to the entity concerned.
  const onPresent = async () => {
    if (launchingRef.current) return;
    launchingRef.current = true;
    setPresenting(true);
    setLaunchError(null);
    try {
      await waitForCompositionEnd();
      await waitForStructuralOps();
      // A launch never overtakes an undo/redo: wait for every queued action
      // and in-flight replay (spec commit 4), then flush and re-read the document.
      await historyActionQueueRef.current;
      await history.waitForIdle();
      const result = await store.flushAll();
      if (!result.ok) {
        if (result.firstProblemSlideId) {
          setSelectedId(result.firstProblemSlideId);
          if (mobileView === "slides") setMobileView(lastWorkViewRef.current);
          focusSlideRow(result.firstProblemSlideId);
        } else {
          document.getElementById("deck-title-input")?.focus();
        }
        setLaunchError(t("editor.launch_blocked"));
        return;
      }
      if (slides.length === 0) {
        setLaunchError(t("editor.launch_blocked"));
        return;
      }
      // Read the FRESH snapshot after the flush: acknowledgements may have
      // advanced the confirmed versions while waiting.
      const fresh = store.getSnapshot();
      // The launch data traverses the V1 contract: the validated document is
      // the single business source for what is launched (order, slide count,
      // content). A null document means an invalid or conflicted value is
      // still in the draft — the launch stays blocked with an explanation.
      const launchDocument = store.getDocument();
      if (!launchDocument || launchDocument.slideOrder.length === 0) {
        setLaunchError(t("editor.launch_blocked"));
        return;
      }
      for (const slideId of launchDocument.slideOrder) {
        const slide = launchDocument.slides[slideId];
        if (!slide || slide.data.type !== "content") continue;
        const graphicError = contentLaunchError(slide.data, slide.imageId);
        if (graphicError) {
          setSelectedId(slideId);
          focusSlideRow(slideId);
          setLaunchError(t(graphicError === "image-required" ? "editor.graphic_image_required" : "editor.graphic_launch_unsupported"));
          return;
        }
      }
      for (const [index, slideId] of launchDocument.slideOrder.entries()) {
        const slide = launchDocument.slides[slideId];
        if (!slide || slide.data.type !== "content") continue;
        const graphic = currentGraphic(slide.data.graphic);
        if (!graphic) continue;
        const overflowIds = await measureGraphicOverflow(graphic);
        const elementId = overflowIds[0];
        if (!elementId) continue;
        const element = graphic.elements[elementId];
        setGraphicSelection({ slideId, elementId });
        setGraphicOverflow((current) => ({ ...current, [slideId]: overflowIds }));
        setSelectedId(slideId);
        focusSlideRow(slideId);
        if (!isMedium) openGraphicProperties();
        setLaunchError(t("editor.graphic_overflow_launch", {
          element: element ? graphicRoleName(element.role) : elementId,
          position: index + 1,
        }));
        return;
      }
      const slideVersions = Object.fromEntries(
        launchDocument.slideOrder.map((sid) => [sid, fresh.slides[sid]?.version ?? 0]),
      );
      try {
        const session = await createSession.mutateAsync({
          deckId: id,
          deckVersion: fresh.titleVersion,
          structureVersion: structureVersionRef.current,
          slideVersions,
        });
        router.push(`/host/${session.pin}`);
      } catch (error) {
        if ((error as { data?: { code?: string } })?.data?.code === "CONFLICT") {
          // Another tab wrote between the flush and the creation: resync and
          // let the host present again from the fresh revision.
          void utils.decks.get.invalidate({ id });
          setLaunchError(t("editor.launch_conflict"));
        } else if (error instanceof Error && error.message.includes("MEDIA_LAUNCH_UNAVAILABLE")) {
          setLaunchError(t("editor.media_launch_unavailable"));
        } else {
          setLaunchError(error instanceof Error ? error.message : t("editor.launch_error"));
        }
      }
    } finally {
      launchingRef.current = false;
      setPresenting(false);
    }
  };

  // Back navigation guard: same waiting as "Present" (composition, structural
  // operations, all saves); on failure stay in the editor with fix / retry /
  // leave-without-saving options.
  const onBack = async () => {
    if (!snapshot.dirty && pendingStructuralRef.current.size === 0 && !history.busy && historyActionPendingRef.current === 0) {
      router.push("/presentations");
      return;
    }
    await waitForCompositionEnd();
    await waitForStructuralOps();
    await historyActionQueueRef.current;
    await history.waitForIdle();
    const result = await store.flushAll();
    if (result.ok) router.push("/presentations");
    else setShowExitDialog(true);
  };

  // Native exit protection while anything risks being lost — evaluated at
  // event time so an in-flight replay or structural operation also protects
  // the close (spec commit 4).
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (store.getSnapshot().dirty || history.busy || pendingStructuralRef.current.size > 0 || historyActionPendingRef.current > 0) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [store, history]);

  // Tab title follows the confirmed deck title.
  useEffect(() => {
    if (!snapshot.titleDirty && snapshot.title) {
      document.title = `${snapshot.title} · ${APP_NAME}`;
    }
  }, [snapshot.title, snapshot.titleDirty]);

  // Modal lifecycle (WCAG 2.2): focus moves into the dialog on open and back
  // to the trigger on close; Escape closes; Tab/Shift+Tab are trapped inside
  // the dialog; the page behind is inert and cannot scroll while open.
  useEffect(() => {
    if (!showAddModal) return;
    const trigger = addSlideTriggerRef.current;
    addModalRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowAddModal(false);
        return;
      }
      if (e.key !== "Tab") return;
      const dialog = addModalRef.current;
      if (!dialog) return;
      const focusables = dialog.querySelectorAll<HTMLElement>(
        "button, [href], input, textarea, select, [tabindex]:not([tabindex='-1'])",
      );
      if (focusables.length === 0) return;
      const first = focusables[0] as HTMLElement;
      const last = focusables[focusables.length - 1] as HTMLElement;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      trigger?.focus();
    };
  }, [showAddModal]);

  // Slides drawer (900-1199px): Escape closes and focus returns to the
  // trigger; the dialog keeps focus while open.
  useEffect(() => {
    if (!slidesDrawerOpen) return;
    const trigger = drawerTriggerRef.current;
    drawerRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSlidesDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      trigger?.focus();
    };
  }, [slidesDrawerOpen]);

  // First slide with a save problem, for the contextual banner.
  const problemId =
    snapshot.order.find((sid) => {
      const status = snapshot.slides[sid]?.status;
      return status === "error" || status === "conflict";
    }) ?? null;
  const problem = problemId ? snapshot.slides[problemId] : null;

  const reloadConflictedSlide = async (slideId: string) => {
    const fresh = await utils.decks.get.fetch({ id });
    store.syncFromServer({
      title: fresh.title,
      titleVersion: fresh.version,
      slides: toSlideDraftInputs(fresh.slides),
      forceSlideIds: [slideId],
    });
    // The explicit server-version replacement invalidates the incompatible
    // history entries for this entity and informs the user.
    history.invalidateEntity(slideId);
    setHistoryNotice(t("editor.history_invalidated"));
  };

  // Explicit title reload (conflict resolution): discards the local title
  // draft only; slide drafts are preserved by the store.
  const reloadConflictedTitle = async () => {
    const fresh = await utils.decks.get.fetch({ id });
    store.syncFromServer({
      title: fresh.title,
      titleVersion: fresh.version,
      slides: toSlideDraftInputs(fresh.slides),
      forceSlideIds: [TITLE_KEY],
    });
    history.invalidateEntity(TITLE_KEY);
    setHistoryNotice(t("editor.history_invalidated"));
  };

  return (
    <GraphicEditorContext.Provider value={graphicEditorContext}>
    <div
      className="flex h-screen min-h-0 flex-col overflow-hidden bg-canvas text-ink"
      style={{ height: "100dvh" }}
      // While a launch is in flight the whole workspace is inert: no new
      // edits, no double clicks — the host watches the single launch through.
      inert={presenting}
      aria-busy={presenting}
      onCompositionStart={() => {
        composingRef.current = true;
        // A validated composition counts as ONE history action: interim
        // updates fold into the open typing group.
        history.suspend();
      }}
      onCompositionEnd={() => {
        composingRef.current = false;
        history.resume();
        compositionEndRef.current?.();
        compositionEndRef.current = null;
      }}
      onPaste={() => {
        // A distinct paste closes the typing group.
        history.closeGroup();
      }}
    >
      <EditorHeader
        onBack={() => void onBack()}
        userLabel={userLabel}
        onPresent={() => void onPresent()}
        presenting={presenting}
        presentDisabled={slides.length === 0}
        onUndo={() => void onUndo()}
        onRedo={() => void onRedo()}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        undoTooltip={undoTooltip}
        redoTooltip={redoTooltip}
      />
      {problem && problemId && (
        <div role="alert" className="flex items-center gap-3 border-b border-line bg-surface px-4 py-2 text-sm text-danger">
          <span className="min-w-0 flex-1 truncate">
            {problem.conflict ? t("editor.save_status_conflict") : problem.error}
          </span>
          {problem.conflict ? (
            <button
              type="button"
              onClick={() => void reloadConflictedSlide(problemId)}
              className="shrink-0 rounded-control border border-line-strong px-2 py-1 text-ink transition-colors duration-fast hover:bg-surface-muted"
            >
              {t("editor.conflict_reload")}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => store.retrySlide(problemId)}
              className="shrink-0 rounded-control border border-line-strong px-2 py-1 text-ink transition-colors duration-fast hover:bg-surface-muted"
            >
              {t("editor.retry")}
            </button>
          )}
        </div>
      )}
      {!problem && (snapshot.titleConflict || snapshot.titleError) && (
        <div role="alert" className="flex items-center gap-3 border-b border-line bg-surface px-4 py-2 text-sm text-danger">
          <span className="min-w-0 flex-1 truncate">
            {snapshot.titleConflict ? t("editor.save_status_conflict") : snapshot.titleError}
          </span>
          {snapshot.titleConflict ? (
            <button
              type="button"
              onClick={() => void reloadConflictedTitle()}
              className="shrink-0 rounded-control border border-line-strong px-2 py-1 text-ink transition-colors duration-fast hover:bg-surface-muted"
            >
              {t("editor.conflict_reload_title")}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => store.retryTitle()}
              className="shrink-0 rounded-control border border-line-strong px-2 py-1 text-ink transition-colors duration-fast hover:bg-surface-muted"
            >
              {t("editor.retry")}
            </button>
          )}
        </div>
      )}
      {launchError && (
        <p role="alert" className="border-b border-line bg-surface px-4 py-2 text-sm text-danger">
          {launchError}
        </p>
      )}
      {moveError && (
        <p role="alert" className="border-b border-line bg-surface px-4 py-2 text-sm text-danger">
          {moveError}
        </p>
      )}
      {historyNotice && (
        <p role="status" className="border-b border-line bg-surface px-4 py-2 text-sm text-ink-muted">
          {historyNotice}
        </p>
      )}
      {/* Polite screen-reader announcement of the last undo/redo action. */}
      <p aria-live="polite" className="sr-only">
        {historyAnnouncement}
      </p>
      {/* Mobile view switcher (<900px): one zone at a time, title, status
          and Present stay in the header. */}
      <nav
        className="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-surface px-2 py-1 min-[900px]:hidden"
        aria-label={t("editor.views")}
      >
        {mobileViews.map((view) => (
          <button
            key={view.id}
            type="button"
            aria-pressed={mobileView === view.id}
            disabled={view.id !== "slides" && !selected}
            onClick={() => {
              setMobileView(view.id);
              if (view.id !== "slides") lastWorkViewRef.current = view.id;
            }}
            className={`min-h-11 shrink-0 rounded-control px-3 py-2 text-sm font-medium transition-colors duration-fast ${
              mobileView === view.id
                ? "bg-primary-soft text-primary"
                : "text-ink-muted hover:bg-surface-muted"
            } disabled:opacity-40`}
          >
            {view.label}
          </button>
        ))}
      </nav>
      <main
        className="flex min-h-0 flex-1 flex-col p-4 sm:p-6"
        inert={showAddModal || showExitDialog || slidesDrawerOpen ? true : undefined}
      >
        {/* Fixed workspace grid: no document scroll, local scrolls only.
            >=1200px: three columns (17% / rest / 29%). 900-1199px: center +
            form, slides in a drawer. <900px: one active view. */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden min-[900px]:grid-cols-[minmax(0,1fr)_minmax(320px,29%)] min-[1200px]:grid-cols-[minmax(220px,17%)_minmax(0,1fr)_minmax(320px,29%)]">
          <aside className="hidden min-h-0 flex-col gap-2 border-line min-[1200px]:flex min-[1200px]:border-r min-[1200px]:pr-4">
            {isWide && (
              <SlideNavList
                slides={slides}
                selectedId={selected?.id ?? null}
                hasProblem={hasProblem}
                onSelect={selectSlide}
                onMove={(slideId, toIndex) => moveSlide.mutate({ deckId: id, slideId, toIndex })}
                onDelete={onDeleteSlide}
                onDragEnd={onSlidesDragEnd}
                onAdd={() => setShowAddModal(true)}
                addTriggerRef={addSlideTriggerRef}
              />
            )}
          </aside>

          {/* Mobile slides view (<900px). */}
          <div
            className={`${mobileView === "slides" ? "flex" : "hidden"} min-h-0 flex-col gap-2 min-[900px]:hidden`}
          >
            {!isMedium && mobileView === "slides" && (
              <SlideNavList
                slides={slides}
                selectedId={selected?.id ?? null}
                hasProblem={hasProblem}
                onSelect={selectSlide}
                onMove={(slideId, toIndex) => moveSlide.mutate({ deckId: id, slideId, toIndex })}
                onDelete={onDeleteSlide}
                onDragEnd={onSlidesDragEnd}
                onAdd={() => setShowAddModal(true)}
                addTriggerRef={addSlideTriggerRef}
              />
            )}
          </div>

          {/* Center: reactive 16:9 preview, notes anchored below. */}
          <section
            className={`${mobileView === "slides" || mobileView === "edit" ? "hidden" : "flex"} min-h-0 min-w-0 flex-col gap-4 min-[900px]:flex`}
          >
            <div className="hidden min-[900px]:flex min-[1200px]:hidden">
              <Button
                type="button"
                ref={drawerTriggerRef}
                variant="outline"
                size="sm"
                aria-expanded={slidesDrawerOpen}
                onClick={() => setSlidesDrawerOpen(true)}
              >
                {t("editor.view_slides")}
              </Button>
            </div>
            {selected ? (
              <>
                <div
                  className={`${mobileView === "notes" ? "hidden" : "flex"} relative min-h-0 min-w-0 flex-1 flex-col min-[900px]:flex`}
                >
                  <SlideStage>
                    <StageProjection
                      deckId={id}
                      slide={selected}
                      position={slides.findIndex((s) => s.id === selected.id) + 1}
                    />
                  </SlideStage>
                  {selectedGraphicElementId && (
                    <Button
                      type="button"
                      size="sm"
                      data-graphic-properties
                      className="absolute bottom-2 right-2 min-[900px]:hidden"
                      onClick={openGraphicProperties}
                    >
                      {t("editor.graphic_properties")}
                    </Button>
                  )}
                </div>
                <div
                  className={`${mobileView === "preview" ? "hidden" : "flex"} flex-col min-[900px]:flex`}
                >
                  <SpeakerNotesEditor key={selected.id} slide={selected} />
                </div>
              </>
            ) : (
              <p className="text-ink-muted">{t("editor.select_slide")}</p>
            )}
          </section>

          {/* Right form panel: fixed type header, scrolling body. */}
          <aside
            className={`${mobileView === "edit" ? "flex" : "hidden"} min-h-0 flex-col overflow-hidden rounded-card border border-line bg-surface min-[900px]:flex`}
          >
            {selected ? (
              <>
                <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3">
                  <SlideTypeIcon type={selected.type} className="h-6 w-6 shrink-0 text-primary" />
                  <h2 className="truncate text-sm font-semibold text-ink">
                    {slideTypeName(selected.type)}
                  </h2>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
                  <SlideDetails slide={selected} />
                  <SlideEditor key={selected.id} deckId={id} slide={selected} />
                </div>
              </>
            ) : (
              <p className="p-4 text-sm text-ink-muted">{t("editor.select_slide")}</p>
            )}
          </aside>
        </div>
      </main>
      {/* Slides drawer (900-1199px): focus kept inside, Escape closes and
          restores focus to the trigger. */}
      {slidesDrawerOpen && isMedium && !isWide && (
        <div
          className="fixed inset-0 z-30 flex bg-black/40 min-[1200px]:hidden"
          onClick={() => setSlidesDrawerOpen(false)}
        >
          <div
            ref={drawerRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={t("editor.view_slides")}
            className="flex h-full w-80 max-w-[85vw] flex-col gap-2 border-r border-line bg-canvas p-4 shadow-raised focus:outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-end">
              <button
                type="button"
                aria-label={t("editor.close_panel")}
                onClick={() => setSlidesDrawerOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-control border border-line-strong text-ink transition-colors duration-fast hover:bg-surface-muted"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="h-4 w-4" aria-hidden="true">
                  <path d="M18 6L6 18" />
                  <path d="M6 6l12 12" />
                </svg>
              </button>
            </div>
            <SlideNavList
              slides={slides}
              selectedId={selected?.id ?? null}
              hasProblem={hasProblem}
              onSelect={selectSlide}
              onMove={(slideId, toIndex) => moveSlide.mutate({ deckId: id, slideId, toIndex })}
              onDelete={onDeleteSlide}
              onDragEnd={onSlidesDragEnd}
              onAdd={() => setShowAddModal(true)}
              addTriggerRef={addSlideTriggerRef}
            />
          </div>
        </div>
      )}
      {/* The modals must live OUTSIDE the inert main, otherwise their buttons
          stay non-interactive while a dialog is open. */}
      {showAddModal && (
        <AddSlideModal
          open
          onClose={() => setShowAddModal(false)}
          dialogRef={addModalRef}
          addSlide={addSlide}
          id={id}
          graphicWritesEnabled={serverDeck.graphicWritesEnabled}
        />
      )}
      {showExitDialog && (
        <ExitDialog
          onFix={() => {
            setShowExitDialog(false);
            const result = snapshot.order.find((sid) => {
              const status = snapshot.slides[sid]?.status;
              return status === "error" || status === "conflict" || status === "invalid";
            });
            if (result) setSelectedId(result);
          }}
          onRetry={() => {
            void (async () => {
              const result = await store.flushAll();
              if (result.ok) router.push("/presentations");
            })();
          }}
          onDiscard={() => router.push("/presentations")}
        />
      )}
    </div>
    </GraphicEditorContext.Provider>
  );
}
