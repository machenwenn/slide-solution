"use client";

import { useEffect, useRef } from "react";
import { t } from "@slide-solution/shared";
import { Button, Dialog, DialogBody, DialogFooter } from "@slide-solution/ui";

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
    // Alertdialog: no overlay-click close and no close button — the host
    // chooses one of the explicit actions (Escape maps to "fix").
    <Dialog dialogRef={dialogRef} role="alertdialog" label={t("editor.exit_title")} className="max-w-md">
      <DialogBody className="py-6">
        <h2 className="text-lg font-bold">{t("editor.exit_title")}</h2>
        <p className="mt-2 text-sm text-ink-muted">{t("editor.exit_message")}</p>
      </DialogBody>
      <DialogFooter>
        <Button type="button" onClick={onFix}>
          {t("editor.exit_correct")}
        </Button>
        <Button type="button" variant="outline" onClick={onRetry}>
          {t("editor.retry")}
        </Button>
        <Button type="button" variant="destructive" onClick={onDiscard}>
          {t("editor.exit_discard")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
