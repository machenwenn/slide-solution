"use client";

import type { ReactNode, RefObject } from "react";

// Shared dialog structure (see DESIGN.md §5): one overlay, one panel, one
// header convention. Panels use the 24px dialog radius, a subtle structural
// border and the raised shadow reserved for floating elements. Focus trap,
// Escape handling and focus restoration stay with the caller (they own the
// dialogRef and the trigger), so behavior is never duplicated here.

export interface DialogProps {
  /** Accessible name when no visible title element is labelled. */
  label?: string;
  /** id of the visible title element, when the dialog has one. */
  labelledBy?: string;
  /** Overlay click close. Omit when the dialog must be dismissed only
   *  through its explicit actions (e.g. an alertdialog). */
  onClose?: () => void;
  /** ARIA role, defaults to "dialog"; use "alertdialog" for blocking
   *  confirmations that demand an explicit choice. */
  role?: "dialog" | "alertdialog";
  dialogRef?: RefObject<HTMLDivElement | null>
  children: ReactNode;
  /** Width constraint, e.g. "max-w-md" or "max-w-5xl". */
  className?: string;
}

export function Dialog({
  label,
  labelledBy,
  onClose,
  role = "dialog",
  dialogRef,
  children,
  className = "",
}: DialogProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/40 p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role={role}
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        className={`flex max-h-full w-full flex-col overflow-hidden rounded-xl border border-line bg-surface text-ink shadow-raised focus:outline-none ${className}`}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

export interface DialogHeaderProps {
  title: ReactNode;
  titleId?: string;
  onClose: () => void;
  closeLabel: string;
  /** Extra actions rendered between the title and the close button. */
  actions?: ReactNode;
}

/** Sticky dialog header: title left, optional actions, ghost close right. */
export function DialogHeader({ title, titleId, onClose, closeLabel, actions }: DialogHeaderProps) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-6 py-4">
      <h2 id={titleId} className="min-w-0 flex-1 truncate text-sm font-semibold uppercase tracking-wide text-ink-muted">
        {title}
      </h2>
      {actions}
      <button
        type="button"
        onClick={onClose}
        aria-label={closeLabel}
        title={closeLabel}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-ink-muted transition-colors duration-fast hover:bg-surface-muted hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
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
  );
}

/** Scrolling dialog body with the standard 24px padding. */
export function DialogBody({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4 ${className}`}>
      {children}
    </div>
  );
}

/** Dialog footer with the standard padding and 12px control spacing. */
export function DialogFooter({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`flex shrink-0 flex-wrap items-center gap-3 border-t border-line px-6 py-4 ${className}`}>
      {children}
    </div>
  );
}
