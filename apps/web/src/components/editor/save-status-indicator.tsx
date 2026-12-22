"use client";

import { t } from "@slide-solution/shared";
import { useDeckDraft } from "@/lib/deck-draft-context";
import type { SaveStatus } from "@/lib/deck-draft-store";

// Single save-state indicator for the whole presentation (spec §7): one icon
// in the header represents every entity. Priority: conflicts and errors,
// then invalid values, then writes in progress, then saved. The space is
// reserved (fixed width) so the header never jumps. Detailed messages are
// available on focus/activation; a polite live region announces significant
// changes without repeating every keystroke.

const STATUS_LABEL: Record<SaveStatus, string> = {
  saved: t("editor.save_status_saved"),
  pending: t("editor.save_status_pending"),
  saving: t("editor.save_status_saving"),
  invalid: t("editor.save_status_invalid"),
  error: t("editor.save_status_error"),
  conflict: t("editor.save_status_conflict"),
};

function StatusIcon({ status }: { status: SaveStatus }) {
  const cls = "h-4 w-4 shrink-0";
  switch (status) {
    case "saved":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={`${cls} text-success`} aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M8.5 12.5l2.5 2.5 4.5-5.5" />
        </svg>
      );
    case "pending":
    case "saving":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={`${cls} text-ink-muted ${status === "saving" ? "motion-safe:animate-spin" : ""}`} aria-hidden="true">
          <path d="M21 12a9 9 0 1 1-2.64-6.36" />
          <path d="M21 3v6h-6" />
        </svg>
      );
    case "invalid":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={`${cls} text-warning`} aria-hidden="true">
          <path d="M12 3L2 21h20L12 3z" />
          <path d="M12 10v4" />
          <path d="M12 17.5v.5" />
        </svg>
      );
    case "error":
    case "conflict":
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={`${cls} text-danger`} aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v6" />
          <path d="M12 16.5v.5" />
        </svg>
      );
  }
}

export function SaveStatusIndicator() {
  const { snapshot, store } = useDeckDraft();
  const status = snapshot.globalStatus;
  const label = STATUS_LABEL[status];
  // First slide in trouble, for the error/conflict detail and retry actions.
  const problemId =
    snapshot.order.find((id) => {
      const s = snapshot.slides[id]?.status;
      return s === "error" || s === "conflict" || s === "invalid";
    }) ?? null;
  const problem = problemId ? snapshot.slides[problemId] : null;
  const detail =
    status === "error" || status === "conflict"
      ? (problem?.error ?? snapshot.titleError ?? label)
      : label;
  return (
    <span className="flex w-6 shrink-0 items-center justify-center" title={detail}>
      <button
        type="button"
        aria-label={label}
        className="flex h-6 w-6 items-center justify-center rounded-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        onClick={() => {
          if (problemId && problem?.status === "error") store.retrySlide(problemId);
          else if (snapshot.titleStatus === "error") store.retryTitle();
        }}
      >
        <StatusIcon status={status} />
      </button>
      <span role="status" aria-live="polite" className="sr-only">
        {label}
      </span>
    </span>
  );
}
