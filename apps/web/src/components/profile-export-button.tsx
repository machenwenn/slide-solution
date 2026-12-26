"use client";

import { useState } from "react";

import { t } from "@slide-solution/shared";
import { useLocale } from "@slide-solution/ui";

import { trpc } from "@/lib/trpc";

// Per-session CSV export from the profile history (spec §16: "Accès à
// l'export CSV"). Reuses the same sessions.exportCsv query as the host
// console — the procedure is host-only, so it only renders for the owner.
export function ProfileExportButton({ sessionId }: { sessionId: string }) {
  useLocale();
  const utils = trpc.useUtils();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onExport = async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await utils.sessions.exportCsv.fetch({ sessionId });
      const blob = new Blob([data.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `session-${data.sessionId}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("host.csv_error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => void onExport()}
        disabled={busy}
        className="text-sm text-primary underline underline-offset-2 transition-colors duration-fast hover:text-primary-hover disabled:opacity-50"
      >
        {t("host.export_csv")}
      </button>
      {error && (
        <span role="alert" className="text-xs text-danger">
          {error}
        </span>
      )}
    </span>
  );
}
