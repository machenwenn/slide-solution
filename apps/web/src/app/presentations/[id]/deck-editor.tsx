"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { APP_NAME, correctIndexesOf, slideCategory, slideDisplayTitle, slideTypeDesc, slideTypeName, t, SLIDE_TYPES, type SlideCategory, type SlideTypeName } from "@slide-solution/shared";
import { getSlideComponents, type EditorSlide } from "@/components/slides";
import { SlideTypeIcon } from "@/components/slides/icons";
import { slidePreviewProps } from "@/components/slides/preview";
import { optionColor } from "@/components/slides/option-colors";
import { EditorHeader } from "@/components/editor/editor-header";
import { SpeakerNotesEditor } from "@/components/editor/speaker-notes-editor";
import { DeckDraftProvider, toSlideDraftInputs, useDeckDraft } from "@/lib/deck-draft-context";
import { trpc } from "@/lib/trpc";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { DragEndEvent } from "@dnd-kit/core";
import { Badge, Button, Card, DndKit, DragOverlayCard, useLocale } from "@slide-solution/ui";

type DeckSlide = EditorSlide;

// Add-slide modal groups the types by their declarative category (quiz /
// content / interactive), in this display order.
const CATEGORY_ORDER: readonly SlideCategory[] = ["quiz", "content", "interactive"];

function slideTypesByCategory(category: SlideCategory): readonly SlideTypeName[] {
  return SLIDE_TYPES.filter((st) => slideCategory(st) === category);
}

// Labels are explicit (t() is typed on literal keys, no dynamic key lookup).
function categoryLabels(): Record<SlideCategory, string> {
  return {
    quiz: t("editor.group_quiz"),
    content: t("editor.group_content"),
    interactive: t("editor.group_interactive"),
  };
}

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

  if (deckQuery.isLoading || !draftDeck) {
    return <main className="min-h-screen bg-canvas p-8 text-ink">{t("editor.loading_deck")}</main>;
  }
  if (deckQuery.error || !serverDeck) {
    return (
      <main className="min-h-screen bg-canvas p-8 text-ink">
        <p className="text-danger">{deckQuery.error?.message ?? t("decks.not_found")}</p>
        <p className="mt-2">
          <Link href="/presentations" className="text-primary underline underline-offset-2">
            {t("decks.back")}
          </Link>
        </p>
      </main>
    );
  }

  return (
    <DeckDraftProvider deckId={id} deck={draftDeck}>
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
    slides: unknown[];
  };
}) {
  useLocale();
  const router = useRouter();
  const utils = trpc.useUtils();
  const { store, snapshot } = useDeckDraft();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showExitDialog, setShowExitDialog] = useState(false);
  const [presenting, setPresenting] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const launchingRef = useRef(false);
  const categoryLabelsMap = categoryLabels();
  // Focus management for the add-slide modal (WCAG 2.2): move focus into the
  // dialog on open, restore it to the trigger on close.
  const addSlideTriggerRef = useRef<HTMLButtonElement>(null);
  const addModalRef = useRef<HTMLDivElement>(null);

  const serverSlides = serverDeck.slides as DeckSlide[];
  // Effective slides: server fields merged with the local drafts, so the
  // preview and the forms reflect typing immediately without waiting for
  // the database. Drafts are keyed by slide ID: reorders never transfer a
  // modification to the element that takes the same position.
  const draftSlides = useMemo(
    () =>
      snapshot.order
        .map((sid) => {
          const server = serverSlides.find((s) => s.id === sid);
          const draft = snapshot.slides[sid];
          if (!server || !draft) return undefined;
          return {
            ...server,
            data: draft.data,
            timerSeconds: draft.timerSeconds,
            speakerNotes: draft.speakerNotes,
            version: draft.version,
          };
        })
        .filter((s): s is DeckSlide => s !== undefined),
    [snapshot.order, snapshot.slides, serverSlides],
  );

  const addSlide = trpc.decks.addSlide.useMutation({
    // Close only on success: on error the dialog stays open (position kept)
    // so the host can retry; double clicks are blocked while pending.
    onSuccess: (created) => {
      setShowAddModal(false);
      // Select the created slide (for quiz types this is the question, not
      // the automatic leaderboard) and let the list scroll it into view.
      setSelectedId(created.id);
      void utils.decks.get.invalidate({ id });
    },
  });
  const deleteSlide = trpc.decks.deleteSlide.useMutation();
  const moveSlide = trpc.decks.moveSlide.useMutation({
    onSuccess: () => utils.decks.get.invalidate({ id }),
    // Roll back the optimistic local order on failure (server order wins).
    onError: () => setOrderedIds(null),
  });
  const createSession = trpc.sessions.create.useMutation();
  // Optimistic display order while a drag is in flight / awaiting the server.
  const [orderedIds, setOrderedIds] = useState<string[] | null>(null);
  // Reset the optimistic order whenever the server data changes (must stay
  // above the early returns: hooks run unconditionally).
  useEffect(() => setOrderedIds(null), [serverDeck.slides]);

  const slides = orderedIds
    ? orderedIds
        .map((sid) => draftSlides.find((s) => s.id === sid))
        .filter((s): s is DeckSlide => s !== undefined)
    : draftSlides;
  const selected = slides.find((s) => s.id === selectedId) ?? slides[0] ?? null;

  // Changing the selection flushes the valid pending changes of the previous
  // slide; navigation itself is immediate and the draft stays keyed by ID.
  const selectSlide = (slideId: string) => {
    if (selectedId && selectedId !== slideId) void store.flushSlide(selectedId);
    setSelectedId(slideId);
  };

  // Individual slide drag&drop in the sidebar (in addition to up/down buttons).
  const onSlidesDragEnd = (e: DragEndEvent) => {
    const { active, over } = e;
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

  // "Present": capture the last keystroke even without blur, wait for every
  // write (data, notes, title), validate all drafts, then create exactly one
  // session from the persisted state. On any problem no session is created
  // and the editor conducts to the slide concerned.
  const onPresent = async () => {
    if (launchingRef.current) return;
    launchingRef.current = true;
    setPresenting(true);
    setLaunchError(null);
    try {
      const result = await store.flushAll();
      if (!result.ok) {
        if (result.firstProblemSlideId) setSelectedId(result.firstProblemSlideId);
        setLaunchError(t("editor.launch_blocked"));
        return;
      }
      const session = await createSession.mutateAsync({ deckId: id });
      router.push(`/host/${session.pin}`);
    } catch (error) {
      setLaunchError(error instanceof Error ? error.message : t("editor.launch_error"));
    } finally {
      launchingRef.current = false;
      setPresenting(false);
    }
  };

  // Back navigation guard: finalize fields and wait for writes; on failure
  // stay in the editor with fix / retry / leave-without-saving options.
  const onBack = async () => {
    if (!snapshot.dirty) {
      router.push("/presentations");
      return;
    }
    const result = await store.flushAll();
    if (result.ok) router.push("/presentations");
    else setShowExitDialog(true);
  };

  // Native exit protection only while changes risk being lost.
  useEffect(() => {
    if (!snapshot.dirty) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [snapshot.dirty]);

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
  };

  return (
    <div className="flex h-dvh min-h-0 flex-col bg-canvas text-ink">
      <EditorHeader
        onBack={() => void onBack()}
        userLabel={userLabel}
        onPresent={() => void onPresent()}
        presenting={presenting}
        presentDisabled={slides.length === 0}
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
      {launchError && (
        <p role="alert" className="border-b border-line bg-surface px-4 py-2 text-sm text-danger">
          {launchError}
        </p>
      )}
      <main
        className="flex min-h-0 flex-1 flex-col p-4 sm:p-6"
        inert={showAddModal || showExitDialog ? true : undefined}
      >
      {/* Left column: add-slide button, then the slide list (scrollable, thin
          separator with the right part). Right column: preview + notes +
          editor for the selected slide. The deck title lives in the header. */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto md:grid-cols-[280px_minmax(0,1fr)] md:overflow-hidden">
        <aside className="flex min-h-0 flex-col gap-2 border-line md:border-r md:pr-4">
          <div>
            <Button type="button" ref={addSlideTriggerRef} onClick={() => setShowAddModal(true)}>
              {t("editor.add_slide_button")}
            </Button>
          </div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-muted">
            {t("editor.slides")}
          </h2>
          <DndKit
            onDragEnd={onSlidesDragEnd}
            overlay={(activeId) => {
              const s = slides.find((x) => x.id === activeId);
              return <DragOverlayCard>{s ? slideTypeName(s.type) : ""}</DragOverlayCard>;
            }}
          >
            <SortableContext items={slides.map((s) => s.id)} strategy={verticalListSortingStrategy}>
              <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-1">
                {slides.map((slide, index) => (
                  <SortableSlideItem
                    key={slide.id}
                    slide={slide}
                    index={index}
                    total={slides.length}
                    selected={selected?.id === slide.id}
                    hasProblem={snapshot.slides[slide.id]?.status === "error" || snapshot.slides[slide.id]?.status === "conflict" || snapshot.slides[slide.id]?.status === "invalid"}
                    onSelect={() => selectSlide(slide.id)}
                    onMove={(toIndex) => moveSlide.mutate({ deckId: id, slideId: slide.id, toIndex })}
                    onDelete={() => onDeleteSlide(slide)}
                  />
                ))}
                {slides.length === 0 && (
                  <li className="text-sm text-ink-muted">{t("editor.no_slides")}</li>
                )}
              </ul>
            </SortableContext>
          </DndKit>
        </aside>

        <section className="flex min-h-0 min-w-0 flex-col gap-4 md:overflow-y-auto md:pr-1">
          {selected && (
            <SlidePreview
              slide={selected}
              position={slides.findIndex((s) => s.id === selected.id) + 1}
            />
          )}
          {selected && <SpeakerNotesEditor key={selected.id} slide={selected} />}
          {selected ? (
            <SlideEditor key={selected.id} deckId={id} slide={selected} />
          ) : (
            <p className="text-ink-muted">{t("editor.select_slide")}</p>
          )}
        </section>
      </div>

      </main>
      {/* The modals must live OUTSIDE the inert main, otherwise their buttons
          stay non-interactive while a dialog is open. */}
      <AddSlideModal
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        dialogRef={addModalRef}
        addSlide={addSlide}
        id={id}
        categoryLabelsMap={categoryLabelsMap}
      />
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
  );
}

// Unsaved-changes exit dialog (spec §7): fix the problems, retry the writes,
// or leave without saving the remaining changes (already-saved work is keep).
function ExitDialog({
  onFix,
  onRetry,
  onDiscard,
}: {
  onFix: () => void;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onFix();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onFix]);
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4">
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-label={t("editor.exit_title")}
        className="w-full max-w-md rounded-card border border-line bg-surface p-6 text-ink shadow-raised focus:outline-none"
      >
        <h2 className="text-lg font-bold">{t("editor.exit_title")}</h2>
        <p className="mt-2 text-sm text-ink-muted">{t("editor.exit_message")}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" onClick={onFix}>
            {t("editor.exit_correct")}
          </Button>
          <Button type="button" variant="outline" onClick={onRetry}>
            {t("editor.retry")}
          </Button>
          <Button type="button" variant="destructive" onClick={onDiscard}>
            {t("editor.exit_discard")}
          </Button>
        </div>
      </div>
    </div>
  );
}

// One sortable row in the sidebar slide list: grip handle (mouse/touch/keyboard
// drag via dnd-kit) + select button + up/down/delete icon buttons. The up/down
// buttons stay as the accessible alternative to dragging.
function SortableSlideItem({
  slide,
  index,
  total,
  selected,
  hasProblem,
  onSelect,
  onMove,
  onDelete,
}: {
  slide: DeckSlide;
  index: number;
  total: number;
  selected: boolean;
  hasProblem: boolean;
  onSelect: () => void;
  onMove: (toIndex: number) => void;
  onDelete: () => void;
}) {
  useLocale();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: slide.id,
  });
  const itemRef = useRef<HTMLLIElement | null>(null);
  // Keep the selected slide visible in the list (notably after an add).
  useEffect(() => {
    if (selected) itemRef.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  return (
    <li
      ref={(node) => {
        setNodeRef(node);
        itemRef.current = node;
      }}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`rounded-control border p-2 text-sm ${
        isDragging ? "opacity-40" : ""
      } ${selected ? "border-primary bg-primary-soft" : "border-line bg-surface"}`}
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label={t("editor.drag_handle")}
          {...attributes}
          {...listeners}
          className="flex h-7 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-control text-ink-muted transition-colors duration-fast hover:bg-surface-muted active:cursor-grabbing"
        >
          <svg
            viewBox="0 0 24 24"
            fill="currentColor"
            className="h-3.5 w-3.5"
            aria-hidden="true"
          >
            <circle cx="9" cy="6" r="1.6" />
            <circle cx="15" cy="6" r="1.6" />
            <circle cx="9" cy="12" r="1.6" />
            <circle cx="15" cy="12" r="1.6" />
            <circle cx="9" cy="18" r="1.6" />
            <circle cx="15" cy="18" r="1.6" />
          </svg>
        </button>
        <button
          type="button"
          onClick={onSelect}
          // The title/question are not shown in the row; they stay available as
          // a tooltip on hover/focus (the preview always shows full content).
          title={slideDisplayTitle(slide.data)}
          className="block min-w-0 flex-1 text-left"
        >
          <span className="flex items-center gap-2">
            <span className={`w-5 shrink-0 text-right font-mono text-xs ${selected ? "font-bold text-primary" : "text-ink-muted"}`}>
              {index + 1}
            </span>
            <SlideTypeIcon type={slide.type} className="h-4 w-4 shrink-0 text-ink-muted" />
            <span className="min-w-0 flex-1 truncate font-medium text-ink">
              {slideTypeName(slide.type)}
            </span>
            {hasProblem && (
              <span className="text-danger" aria-label={t("editor.save_status_invalid")}>
                ⚠
              </span>
            )}
            {slide.timerSeconds != null && (
              <span className="shrink-0 font-mono text-xs text-ink-muted">{slide.timerSeconds}s</span>
            )}
          </span>
        </button>
      </div>
      <div className="mt-1 flex gap-1 text-xs">
        <button
          type="button"
          aria-label={t("editor.up")}
          disabled={index === 0}
          onClick={() => onMove(index - 1)}
          className="flex h-7 w-7 items-center justify-center rounded-control border border-line-strong text-ink-muted transition-colors duration-fast hover:bg-surface-muted disabled:opacity-30"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
            <path d="M18 15l-6-6-6 6" />
          </svg>
        </button>
        <button
          type="button"
          aria-label={t("editor.down")}
          disabled={index === total - 1}
          onClick={() => onMove(index + 1)}
          className="flex h-7 w-7 items-center justify-center rounded-control border border-line-strong text-ink-muted transition-colors duration-fast hover:bg-surface-muted disabled:opacity-30"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        <button
          type="button"
          aria-label={t("editor.delete")}
          onClick={onDelete}
          className="flex h-7 w-7 items-center justify-center rounded-control border border-line-strong text-danger transition-colors duration-fast hover:bg-danger/10"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
            <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
          </svg>
        </button>
      </div>
    </li>
  );
}

function AddSlideModal({
  open,
  onClose,
  dialogRef,
  addSlide,
  id,
  categoryLabelsMap,
}: {
  open: boolean;
  onClose: () => void;
  dialogRef: React.RefObject<HTMLDivElement | null>;
  addSlide: { isPending: boolean; isError: boolean; error: { message: string } | null; mutate: (v: { id: string; type: SlideTypeName }, opts?: { onSuccess?: (created: { id: string }) => void }) => void };
  id: string;
  categoryLabelsMap: Record<SlideCategory, string>;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="flex max-h-[calc(100dvh-2rem)] w-full max-w-5xl flex-col overflow-hidden rounded-card border border-line bg-surface text-ink shadow-raised focus:outline-none"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={t("editor.slide_types")}
          >
            <div className="flex shrink-0 items-center justify-between border-b border-line px-6 py-4">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-muted">
                {t("editor.slide_types")}
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label={t("editor.close")}
                className="rounded-control border border-line-strong px-2 py-1 text-ink transition-colors duration-fast hover:bg-surface-muted"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  className="h-4 w-4"
                  aria-hidden="true"
                >
                  <path d="M18 6L6 18" />
                  <path d="M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">
              {addSlide.isError && (
                <p role="alert" className="mb-3 text-sm text-danger">
                  {addSlide.error?.message ?? t("editor.add")}
                </p>
              )}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {CATEGORY_ORDER.map((category) => (
                  <section key={category}>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                      {categoryLabelsMap[category]}
                    </h3>
                    <ul className="mt-2 flex flex-col gap-2">
                      {slideTypesByCategory(category).map((st) => (
                        <li key={st}>
                          {/* The whole card is one button: stable data-slide-type
                              is the test hook; the accessible name is the
                              translated "Add {name} slide"; description via
                              aria-describedby. */}
                          <button
                            type="button"
                            data-slide-type={st}
                            aria-label={t("editor.add_slide", { type: slideTypeName(st) })}
                            aria-describedby={`slide-type-desc-${st}`}
                            disabled={addSlide.isPending}
                            onClick={() => addSlide.mutate({ id, type: st })}
                            className="flex w-full flex-col gap-1 rounded-card border border-line bg-surface px-4 py-3 text-left transition-colors duration-fast hover:border-primary hover:bg-primary-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
                          >
                            <span className="flex items-center gap-2">
                              <SlideTypeIcon type={st} className="h-6 w-6 shrink-0 text-primary" />
                              <span className="font-semibold text-ink">{slideTypeName(st)}</span>
                            </span>
                            <span id={`slide-type-desc-${st}`} className="text-sm text-ink-muted">
                              {slideTypeDesc(st)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            </div>
          </div>
    </div>
  );
}

// Read-only summary of the selected slide's content, shown above the editor.
// Fed with the effective (draft-merged) slide: it reflects typing immediately.
function SlidePreview({ slide, position }: { slide: DeckSlide; position: number }) {
  const d = slide.data;
  return (
    <Card>
      <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-muted">
        {t("editor.preview")}
      </h2>
      <div className="mt-2 flex items-center gap-2 text-sm text-ink-muted">
        <span className="font-mono tabular-nums">#{position}</span>
        <Badge tone="primary">{slideTypeName(slide.type)}</Badge>
        {slide.timerSeconds !== null && (
          <span className="font-mono">{slide.timerSeconds}s</span>
        )}
      </div>
      {/* Graphical preview: the real projector component with local-only dummy
          props (no socket, nothing persisted). */}
      {(() => {
        const components = getSlideComponents(slide.type);
        if (!components) return null;
        const Projector = components.projector;
        return (
          <div className="mt-3 overflow-hidden rounded-card border border-line bg-canvas p-4">
            <Projector {...slidePreviewProps(slide, position)} />
          </div>
        );
      })()}
      {/* Heading already shows the question for title-less (quiz) slides —
          never render it twice. */}
      <h3 className="mt-2 text-xl font-bold text-ink">{slideDisplayTitle(d)}</h3>
      {"question" in d && d.question !== slideDisplayTitle(d) && (
        <p className="mt-1 text-ink">{d.question}</p>
      )}
      {"prompt" in d && d.prompt !== slideDisplayTitle(d) && (
        <p className="mt-1 text-ink">{d.prompt}</p>
      )}
      {"body" in d && d.body && (
        <p className="mt-1 whitespace-pre-wrap text-ink">{d.body}</p>
      )}
      {"statements" in d && (
        <div className="mt-2">
          <p className="text-sm text-ink-muted">{t("editor.statements")}</p>
          <ol className="mt-1 flex flex-col gap-1">
            {d.statements.map((statement, i) => (
              <li key={i} className="rounded-control border border-line bg-surface px-2 py-1">
                {i + 1}. {statement}
              </li>
            ))}
          </ol>
        </div>
      )}
      {"pairs" in d && (
        <div className="mt-2">
          <p className="text-sm text-ink-muted">{t("editor.pairs")}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {d.pairs.map((pair, i) => (
              <li key={i} className="rounded-control border border-line bg-surface px-2 py-1">
                <span className="font-semibold">{pair.prompt}</span>
                <span className="mx-1 text-ink-muted">→</span>
                <span>{pair.answer}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {"acceptedAnswers" in d && (
        <div className="mt-2">
          <p className="text-sm text-ink-muted">{t("editor.accepted_answers")}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {d.acceptedAnswers.map((answer, i) => (
              <li key={i} className="rounded-control border border-line bg-surface px-2 py-1">
                {answer}
              </li>
            ))}
          </ul>
        </div>
      )}
      {"options" in d && (
        <div className="mt-2">
          <p className="text-sm text-ink-muted">{t("editor.options")}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {d.options.map((option, i) => {
              const isCorrect = d.type === "pickanswer" && correctIndexesOf(d).includes(i);
              return (
                <li
                  key={i}
                  className={`rounded border px-2 py-1 ${optionColor(i).box}`}
                >
                  {option}
                  {isCorrect && " ✓"}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Card>
  );
}

// The editor form is slide-type specific and lives in components/slides/<type>.tsx;
// this page only dispatches through the registry.
function SlideEditor({ deckId, slide }: { deckId: string; slide: DeckSlide }) {
  const components = getSlideComponents(slide.type);
  if (!components) {
    return <p className="text-ink-muted">{t("editor.unsupported_slide_type", { type: slide.type })}</p>;
  }
  return <components.editor deckId={deckId} slide={slide} />;
}
