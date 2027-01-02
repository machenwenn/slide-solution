"use client";

import type { ReactNode, RefObject } from "react";
import { IconButton } from "./Button";

export interface DialogProps {
  label?: string;
  labelledBy?: string;
  onClose?: () => void;
  role?: "dialog" | "alertdialog";
  dialogRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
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
        onClick={(event) => event.stopPropagation()}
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
  actions?: ReactNode;
}

export function DialogHeader({ title, titleId, onClose, closeLabel, actions }: DialogHeaderProps) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-6 py-4">
      <h2 id={titleId} className="min-w-0 flex-1 truncate text-sm font-semibold uppercase tracking-wide text-ink-muted">
        {title}
      </h2>
      {actions}
      <IconButton label={closeLabel} onClick={onClose} className="shrink-0">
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
      </IconButton>
    </div>
  );
}

export function DialogBody({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4 ${className}`}>
      {children}
    </div>
  );
}

export function DialogFooter({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`flex shrink-0 flex-wrap items-center gap-3 border-t border-line px-6 py-4 ${className}`}>
      {children}
    </div>
  );
}
