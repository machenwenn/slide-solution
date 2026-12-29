"use client";

import { useRef } from "react";
import { DECK_TITLE_MAX_LENGTH, t } from "@slide-solution/shared";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { Button } from "@slide-solution/ui";
import { SaveStatusIndicator } from "./save-status-indicator";

// Dedicated header for the editor route only: back arrow, disabled
// menu (no action yet — no fake entries), editable deck title with the save
// indicator adjacent, flexible space, host identity, and the single primary
// "Present" action. The generic UserHeader stays on all other pages.
export function EditorHeader({
  onBack,
  userLabel,
  onPresent,
  onPresentFromCurrent,
  currentPosition,
  presenting,
  presentDisabled,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  undoTooltip,
  redoTooltip,
}: {
  onBack: () => void;
  userLabel: string;
  onPresent: () => void;
  onPresentFromCurrent: () => void;
  currentPosition: number;
  presenting: boolean;
  presentDisabled: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  undoTooltip: string;
  redoTooltip: string;
}) {
  const { store, snapshot } = useDeckDraft();
  // IME composition guard: Enter must not finalize while a composition
  // (e.g. Chinese input) is in progress.
  const composingRef = useRef(false);

  return (
    <header className="flex h-16 shrink-0 items-center gap-2 border-b border-line bg-surface px-4 sm:px-6">
      <button
        type="button"
        onClick={onBack}
        aria-label={t("decks.back")}
        title={t("decks.back")}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-ink transition-colors duration-fast hover:bg-surface-muted"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
          <path d="M19 12H5" />
          <path d="M12 19l-7-7 7-7" />
        </svg>
      </button>
      <button
        type="button"
        disabled
        aria-label={t("editor.menu_unavailable")}
        title={t("editor.menu_unavailable")}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-ink-muted disabled:cursor-not-allowed disabled:opacity-40"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="h-4 w-4" aria-hidden="true">
          <path d="M4 7h16" />
          <path d="M4 12h16" />
          <path d="M4 17h16" />
        </svg>
      </button>
      <div className="flex min-w-0 items-center gap-1">
        <input
          id="deck-title-input"
          value={snapshot.title}
          onChange={(e) => store.setTitle(e.target.value)}
          onBlur={() => void store.flushTitle()}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !composingRef.current) {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          maxLength={DECK_TITLE_MAX_LENGTH}
          aria-label={t("editor.title")}
          aria-invalid={!snapshot.titleValid}
          className="w-32 min-w-0 truncate rounded-control border border-transparent bg-transparent px-2 py-1 text-lg font-bold text-ink transition-colors duration-fast hover:border-line-strong focus:border-line-strong focus:bg-surface focus:outline-none sm:w-48 lg:w-64"
        />
        <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-line" />
        <SaveStatusIndicator />
        {/* Undo/redo: curved arrows right after the save status. Disabled when
            the stack is empty or an incompatible operation is in flight;
            tooltips carry the shortcut and the action concerned. */}
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label={t("editor.undo")}
          title={undoTooltip}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-ink transition-colors duration-fast hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-40"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
            <path d="M9 14 4 9l5-5" />
            <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
          </svg>
        </button>
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label={t("editor.redo")}
          title={redoTooltip}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-ink transition-colors duration-fast hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-40"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
            <path d="m15 14 5-5-5-5" />
            <path d="M20 9H10a6 6 0 0 0 0 12h3" />
          </svg>
        </button>
      </div>
      <div className="flex-1" />
      <span className="hidden max-w-40 truncate text-sm text-ink-muted md:inline" title={userLabel}>
        {userLabel}
      </span>
      <details className="relative">
        <summary className="flex min-h-11 cursor-pointer list-none items-center rounded-control border border-line-strong px-3 text-sm font-semibold text-ink hover:bg-surface-muted">
          {t("editor.present_options")}
        </summary>
        <div className="absolute right-0 z-50 mt-2 flex w-64 flex-col rounded-card border border-line-strong bg-surface p-2 shadow-raised">
          <button
            type="button"
            className="rounded-control px-3 py-2 text-left text-sm text-ink hover:bg-surface-muted"
            onClick={(event) => {
              event.currentTarget.closest("details")?.removeAttribute("open");
              onPresent();
            }}
          >
            {t("editor.from_beginning")}
          </button>
          <button
            type="button"
            disabled={currentPosition < 1 || presentDisabled || presenting}
            className="rounded-control px-3 py-2 text-left text-sm text-ink hover:bg-surface-muted disabled:opacity-40"
            onClick={(event) => {
              event.currentTarget.closest("details")?.removeAttribute("open");
              onPresentFromCurrent();
            }}
          >
            {t("editor.from_current", { position: currentPosition })}
          </button>
        </div>
      </details>
      <Button
        type="button"
        onClick={onPresent}
        disabled={presentDisabled || presenting}
        loading={presenting}
        className="rounded-[6px]"
      >
        {presenting ? t("editor.starting") : t("editor.start_live")}
      </Button>
    </header>
  );
}
