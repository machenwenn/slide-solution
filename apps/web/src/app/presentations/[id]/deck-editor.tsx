"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { APP_NAME, currentGraphicDocument, slideTypeName, t } from "@slide-solution/shared";
import { GraphicEditorContext } from "@/lib/graphic-editor-context";
import { effectiveContentWritesEnabled } from "@/lib/content-write-capabilities";
import { GraphicObjectActions } from "@/components/content-graphic/GraphicObjectActions";
import { SlideTypeIcon } from "@/components/slides/icons";
import { EditorHeader } from "@/components/editor/editor-header";
import { SpeakerNotesEditor } from "@/components/editor/speaker-notes-editor";
import { SlideStage } from "@/components/editor/slide-stage";
import { AddSlideModal } from "@/components/editor/add-slide-modal";
import { ExitDialog } from "@/components/editor/exit-dialog";
import { SlideDetails } from "@/components/editor/slide-details";
import { SlideEditor, StageProjection } from "@/components/editor/slide-renderer";
import { SlideNavList } from "@/components/editor/slide-nav-list";
import { SlideGridOverlay } from "@/components/editor/slide-grid-overlay";
import { useMediaQuery } from "@/components/editor/use-media-query";
import { useSlideStructure } from "@/components/editor/useSlideStructure";
import { useGraphicSelection } from "@/components/editor/useGraphicSelection";
import { useEditorOperations } from "@/components/editor/useEditorOperations";
import { useEditorHistoryBindings } from "@/components/editor/useEditorHistoryBindings";
import { usePresentationLaunch } from "@/components/editor/usePresentationLaunch";
import type { DeckSlide, MobileView } from "@/components/editor/editor-types";
import type { MediaPickerCapabilities } from "@/components/media-picker/types";
import { DeckDraftProvider, toSlideDraftInputs, useDeckDraft } from "@/lib/deck-draft-context";
import { EffectiveSlideMerge } from "@/lib/effective-slides";
import { TITLE_KEY } from "@/lib/deck-draft-store";
import { trpc } from "@/lib/trpc";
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
    <DeckDraftProvider
      key={id}
      deckId={id}
      deck={draftDeck}
      contentWritesEnabled={serverDeck.contentWritesEnabled}
      mediaWritesEnabled={serverDeck.mediaWritesEnabled}
    >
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
    contentWritesEnabled: boolean;
    mediaWritesEnabled: boolean;
    mediaCapabilities: MediaPickerCapabilities;
    slides: unknown[];
  };
}) {
  useLocale();
  const utils = trpc.useUtils();
  const { store, snapshot, history } = useDeckDraft();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [contentFocusSlideId, setContentFocusSlideId] = useState<string | null>(null);
  const [showExitDialog, setShowExitDialog] = useState(false);
  // Responsive workspace: one active view below 900px, slides
  // drawer between 900 and 1199px, three columns from 1200px up.
  const [mobileView, setMobileView] = useState<MobileView>("preview");
  const lastWorkViewRef = useRef<Exclude<MobileView, "slides">>("preview");
  const [slidesDrawerOpen, setSlidesDrawerOpen] = useState(false);
  const drawerTriggerRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  // Grid view is a local, ephemeral navigator mode: never persisted in the
  // deck, the URL or the undo history, and reset on deck change (the
  // provider below is keyed by deck id).
  const [gridOpen, setGridOpen] = useState(false);
  const gridOpenRef = useRef(gridOpen);
  const gridToggleRef = useRef<HTMLButtonElement>(null);
  const gridAddTriggerRef = useRef<HTMLButtonElement>(null);
  const stageWorkspaceRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    gridOpenRef.current = gridOpen;
  }, [gridOpen]);
  const isWide = useMediaQuery("(min-width: 1200px)");
  const isMedium = useMediaQuery("(min-width: 900px)");
  const [presenting, setPresenting] = useState(false);
  // Set when a drag ends: the click that follows a pointer drop must not
  // select the row (distinguishing click from drag).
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
  // find per slide and per keystroke, keeping decks of 100 and 500 slides
  // responsive.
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

  const {
    pendingOperationsRef: pendingStructuralRef,
    trackOperation: trackStructural,
    waitForOperations: waitForStructuralOps,
  } = useEditorOperations();

  const {
    notifyHistoryChange: forceHistoryRender,
    waitForCompositionEnd,
    waitForHistoryActions,
    hasPendingHistoryActions,
    compositionHandlers,
    onUndo,
    onRedo,
    undoTooltip,
    redoTooltip,
    historyNotice,
    setHistoryNotice,
    historyAnnouncement,
  } = useEditorHistoryBindings({
    showAddModal,
    showExitDialog,
    presenting,
    onFollowSlide: followSlide,
  });

  const {
    structureVersionRef,
    suppressSelectRef,
    slides,
    slidesById,
    moveError,
    addSlide,
    moveSlide,
    onSlidesDragEnd,
    onDeleteSlide,
  } = useSlideStructure({
    id,
    structureVersion: serverDeck.structureVersion,
    serverSlides: serverDeck.slides,
    draftSlides,
    setSelectedId,
    closeAddModal: () => setShowAddModal(false),
    trackStructural,
    onHistoryChange: forceHistoryRender,
    onSlideAdded: () => {
      setGridOpen(false);
      setSlidesDrawerOpen(false);
      setMobileView((current) => (current === "slides" ? lastWorkViewRef.current : current));
    },
  });

  const selected = (selectedId ? slidesById.get(selectedId) : undefined) ?? slides[0] ?? null;
  const selectedSlideId = selected?.id ?? null;
  const stageSelected = selected?.contentReview?.candidateData && selected.data.type === "content"
    ? {
        ...selected,
        data: selected.contentReview.candidateData,
        imageId: selected.contentReview.candidateImageId ?? null,
      }
    : selected;
  const openGraphicProperties = useCallback(() => {
    setMobileView("edit");
    lastWorkViewRef.current = "edit";
  }, []);
  const selectedGraphic = stageSelected?.data.type === "content"
    ? currentGraphicDocument(stageSelected.data.graphic)
    : null;
  const selectedGraphicElementIds = stageSelected?.data.type === "content" && stageSelected.data.graphic &&
    "elementOrder" in stageSelected.data.graphic && Array.isArray(stageSelected.data.graphic.elementOrder)
    ? stageSelected.data.graphic.elementOrder.flatMap((id) => typeof id === "string" ? [id] : [])
    : [];
  const writesEnabled = effectiveContentWritesEnabled(
    selectedGraphic,
    serverDeck.contentWritesEnabled,
    serverDeck.mediaWritesEnabled,
    stageSelected?.contentReview?.normalizationBlocked ?? false,
    stageSelected?.sourceMediaWritesRequired ?? false,
  );
  const {
    context: graphicEditorContext,
    selectedGraphicElementId,
  } = useGraphicSelection({
    selectedSlideId,
    availableElementIds: selectedGraphicElementIds,
    writesEnabled,
    contentWritesEnabled: serverDeck.contentWritesEnabled,
    mediaWritesEnabled: serverDeck.mediaWritesEnabled,
    contentReviewReason: stageSelected?.contentReview?.reason,
    trackOperation: trackStructural,
    onOpenProperties: openGraphicProperties,
    mediaCapabilities: serverDeck.mediaCapabilities,
  });

  // Changing the selection flushes the valid pending changes of the previous
  // slide; navigation itself is immediate and the draft stays keyed by ID.
  const selectSlide = (slideId: string) => {
    if (suppressSelectRef.current) return;
    if (selectedId && selectedId !== slideId) void store.flushSlide(selectedId);
    // Changing slide closes the typing group: the next keystroke starts a
    // new history entry.
    history.closeGroup();
    setSelectedId(slideId);
    if (mobileView === "slides") setMobileView(lastWorkViewRef.current);
    setSlidesDrawerOpen(false);
  };

  // Focus the row of a slide (used to conduct the host to the entity that
  // blocks a launch). Tiles of the closing grid layer are skipped: they
  // share the data-slide-row marker but never receive focus.
  const focusSlideRow = (slideId: string) => {
    setTimeout(() => {
      const rows = document.querySelectorAll<HTMLElement>(`[data-slide-row="${slideId}"]`);
      const target = Array.from(rows).find((el) => !el.closest("[data-grid-overlay]"));
      target?.focus();
    }, 0);
  };

  function followSlide(slideId: string) {
    // A validation or launch flow that needs the editor exits the grid.
    setGridOpen(false);
    selectSlide(slideId);
    focusSlideRow(slideId);
  }

  // Explicit grid close (button or Escape): the regular navigator of the
  // current breakpoint returns with the selection unchanged — left column
  // at >=1200px, open Slides drawer at 900–1199px, Slides tab below 900px —
  // and focus returns to the toggle without moving the document. The host
  // follows the breakpoint in effect at close time, so crossing breakpoints
  // while the grid is open never strands focus or leaves a second list.
  const closeGrid = () => {
    setGridOpen(false);
    if (!isWide && isMedium) setSlidesDrawerOpen(true);
    else if (!isMedium) setMobileView("slides");
    setTimeout(() => gridToggleRef.current?.focus(), 0);
  };

  // One activation path for grid tiles: the existing selection path runs
  // exactly once (even for the current slide), then the normal workspace
  // shows the slide. Suppressed post-drag clicks and stale IDs keep the
  // grid open.
  const handleGridSelect = (slideId: string) => {
    if (suppressSelectRef.current) return;
    if (!slidesById.has(slideId)) return;
    const wide = isWide;
    const medium = isMedium;
    selectSlide(slideId);
    setGridOpen(false);
    if (wide) {
      focusSlideRow(slideId);
    } else if (medium) {
      setTimeout(() => drawerTriggerRef.current?.focus(), 0);
    } else {
      const view = lastWorkViewRef.current;
      setTimeout(() => {
        document.querySelector<HTMLElement>(`[data-mobile-view="${view}"]`)?.focus();
      }, 0);
    }
  };

  const { onPresent, onBack, launchError, retryExit, discardExit, fixExit } = usePresentationLaunch({
    id,
    slides,
    structureVersionRef,
    mobileView,
    setMobileView,
    lastWorkViewRef,
    pendingOperationsRef: pendingStructuralRef,
    waitForOperations: waitForStructuralOps,
    waitForCompositionEnd,
    waitForHistoryActions,
    hasPendingHistoryActions,
    setSelectedId,
    focusSlideRow,
    setPresenting,
    setShowExitDialog,
  });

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
    };
  }, [showAddModal]);

  // Focus restoration after the add modal closes: back to the Add button
  // that opened it — the grid toolbar one when the grid is still open, the
  // navigator one otherwise. Read from committed state so a creation that
  // closes the modal and the grid in the same commit targets the navigator.
  const addModalWasOpenRef = useRef(false);
  useEffect(() => {
    if (showAddModal) {
      addModalWasOpenRef.current = true;
      return;
    }
    if (!addModalWasOpenRef.current) return;
    addModalWasOpenRef.current = false;
    const target = gridOpen ? gridAddTriggerRef.current : addSlideTriggerRef.current;
    target?.focus();
  }, [showAddModal, gridOpen]);

  // Slides drawer (900-1199px): Escape closes and focus returns to the
  // trigger; the dialog keeps focus while open. While the grid owns focus,
  // the drawer focus trap, Escape listener and focus restoration are
  // suspended and re-enabled only when returning to the drawer.
  useEffect(() => {
    if (!slidesDrawerOpen || gridOpen) return;
    drawerRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSlidesDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [slidesDrawerOpen, gridOpen]);

  // Focus returns to the drawer trigger only when the drawer actually
  // closes; while the grid opens or owns focus, the grid manages focus.
  const drawerWasOpenRef = useRef(false);
  useEffect(() => {
    if (slidesDrawerOpen && !gridOpen) {
      drawerWasOpenRef.current = true;
      return;
    }
    if (!drawerWasOpenRef.current) return;
    drawerWasOpenRef.current = false;
    if (gridOpen) return;
    drawerTriggerRef.current?.focus();
  }, [slidesDrawerOpen, gridOpen]);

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

  // While the grid owns input, the fixed graphic gesture portal is
  // suspended: no hit target stays live behind the layer.
  const graphicContextValue = useMemo(
    () => ({ ...graphicEditorContext, suspended: gridOpen }),
    [graphicEditorContext, gridOpen],
  );

  return (
    <GraphicEditorContext.Provider value={graphicContextValue}>
    <div
      className="flex h-screen min-h-0 flex-col overflow-hidden bg-canvas text-ink"
      style={{ height: "100dvh" }}
      // While a launch is in flight the whole workspace is inert: no new
      // edits, no double clicks — the host watches the single launch through.
      inert={presenting}
      aria-busy={presenting}
      {...compositionHandlers}
    >
      {/* While the grid is open, every background control is inert; the
          grid layer itself and the higher dialogs stay operable. The
          wrapper keeps the exact previous flex layout. */}
      <div className="flex min-h-0 flex-1 flex-col" inert={gridOpen ? true : undefined}>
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
            data-mobile-view={view.id}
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
        className="flex min-h-0 flex-1 flex-col"
        inert={showAddModal || showExitDialog || slidesDrawerOpen ? true : undefined}
      >
        {/* Fixed workspace grid: no document scroll, local scrolls only.
            >=1200px: three columns (17% / rest / 29%). 900-1199px: center +
            form, slides in a drawer. <900px: one active view. The grid
            carries the workspace padding so the slides column can bleed
            to the left/top/bottom edges (negative margins below). */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden p-4 sm:p-6 min-[900px]:grid-cols-[minmax(0,1fr)_minmax(320px,29%)] min-[1200px]:grid-cols-[minmax(220px,17%)_minmax(0,1fr)_minmax(320px,29%)]">
          {/* Full-bleed left column: negative margins cancel the grid
              padding, inner padding keeps the content in place. Its
              scrollbar (right edge) replaces the old separator border. */}
          <aside className="hidden min-h-0 flex-col -ml-4 -mt-4 -mb-4 p-4 sm:-ml-6 sm:-mt-6 sm:-mb-6 sm:p-6 min-[1200px]:flex min-[1200px]:pr-0">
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
                onOpenGrid={() => setGridOpen(true)}
                gridToggleRef={gridToggleRef}
                gridOpen={gridOpen}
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
                onOpenGrid={() => setGridOpen(true)}
                gridToggleRef={gridToggleRef}
                gridOpen={gridOpen}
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
                  {selected?.contentReview && selectedGraphic?.schemaVersion === 2 && (
                    <div className="hidden min-[900px]:flex">
                      <GraphicObjectActions deckId={id} slide={stageSelected ?? selected} />
                    </div>
                  )}
                  <SlideStage
                    graphic={stageSelected?.data.type === "content" && stageSelected.data.graphic !== undefined}
                    workspaceRef={stageWorkspaceRef}
                  >
                    <StageProjection
                      deckId={id}
                      slide={stageSelected ?? selected}
                      position={slides.findIndex((s) => s.id === selected.id) + 1}
                      workspaceRef={stageWorkspaceRef}
                      focusTitle={contentFocusSlideId === selected.id}
                      onFocusTitleHandled={() => setContentFocusSlideId(null)}
                    />
                  </SlideStage>
                  {selectedGraphicElementId && (
                    <Button
                      type="button"
                      size="sm"
                      data-graphic-properties
                      className="absolute bottom-2 right-2 z-30 min-[900px]:hidden"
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
                  {!(selected.data.type === "content" && selected.data.graphic !== undefined) && (
                    <SlideDetails slide={selected} />
                  )}
                  <SlideEditor key={selected.id} deckId={id} slide={selected} />
                </div>
              </>
            ) : (
              <p className="p-4 text-sm text-ink-muted">{t("editor.select_slide")}</p>
            )}
          </aside>
        </div>
      </main>
      </div>
      {/* Slides drawer (900-1199px): focus kept inside, Escape closes and
          restores focus to the trigger. Inert while the grid covers it. */}
      {slidesDrawerOpen && isMedium && !isWide && (
        <div
          className="fixed inset-0 z-30 flex bg-black/40 min-[1200px]:hidden"
          inert={gridOpen ? true : undefined}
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
              onOpenGrid={() => setGridOpen(true)}
              gridToggleRef={gridToggleRef}
              gridOpen={gridOpen}
            />
          </div>
        </div>
      )}
      {/* Grid view: viewport-filling navigator layer above the workspace and
          the drawer, below the modals. Opening and closing never flush,
          patch, reorder or touch history; selection uses the one existing
          path above. */}
      <SlideGridOverlay
        open={gridOpen}
        title={snapshot.title}
        slides={slides}
        selectedId={selected?.id ?? null}
        hasProblem={hasProblem}
        onSelect={handleGridSelect}
        onClose={closeGrid}
        onMove={(slideId, toIndex) => moveSlide.mutate({ deckId: id, slideId, toIndex })}
        onDelete={onDeleteSlide}
        onDragEnd={onSlidesDragEnd}
        onAdd={() => setShowAddModal(true)}
        addTriggerRef={gridAddTriggerRef}
        escapeDisabled={showAddModal || showExitDialog}
      />
      {/* The modals must live OUTSIDE the inert main, otherwise their buttons
          stay non-interactive while a dialog is open. */}
      {showAddModal && (
        <AddSlideModal
          open
          onClose={() => setShowAddModal(false)}
          dialogRef={addModalRef}
          addSlide={addSlide}
          id={id}
          contentWritesEnabled={serverDeck.contentWritesEnabled}
          onContentCreated={setContentFocusSlideId}
        />
      )}
      {showExitDialog && (
        <ExitDialog
          onFix={fixExit}
          onRetry={() => void retryExit()}
          onDiscard={discardExit}
        />
      )}
    </div>
    </GraphicEditorContext.Provider>
  );
}
