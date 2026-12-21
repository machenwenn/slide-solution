"use client";

import { t } from "@slide-solution/shared";

import { useRouter } from "next/navigation";
import { trpc } from "@/lib/trpc";
import { Button, useLocale } from "@slide-solution/ui";

export function StartLiveButton({ deckId }: { deckId: string }) {
  useLocale();
  const router = useRouter();
  const create = trpc.sessions.create.useMutation({
    onSuccess: (s) => router.push(`/host/${s.pin}`),
  });
  return (
    <Button
      type="button"
      onClick={() => create.mutate({ deckId })}
      disabled={create.isPending}
      loading={create.isPending}
    >
      {create.isPending ? t("editor.starting") : t("editor.start_live")}
    </Button>
  );
}
