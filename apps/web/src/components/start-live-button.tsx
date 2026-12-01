"use client";

import { t } from "@slide-solution/shared";

import { useRouter } from "next/navigation";
import { trpc } from "@/lib/trpc";
import { useLocale } from "@slide-solution/ui";

export function StartLiveButton({ deckId }: { deckId: string }) {
  useLocale();
  const router = useRouter();
  const create = trpc.sessions.create.useMutation({
    onSuccess: (s) => router.push(`/host/${s.pin}`),
  });
  return (
    <button
      type="button"
      onClick={() => create.mutate({ deckId })}
      disabled={create.isPending}
      className="rounded bg-green-700 px-3 py-1 text-white disabled:opacity-50"
    >
      {create.isPending ? t("editor.starting") : t("editor.start_live")}
    </button>
  );
}
