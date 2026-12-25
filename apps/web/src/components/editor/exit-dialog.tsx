"use client";

import { useEffect, useRef } from "react";
import { t } from "@slide-solution/shared";
import { Button } from "@slide-solution/ui";

export function ExitDialog({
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
