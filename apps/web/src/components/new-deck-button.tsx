"use client";

import { DECK_TITLE_MAX_LENGTH, t } from "@slide-solution/shared";

import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";
import { trpc } from "@/lib/trpc";
import { useLocale } from "@slide-solution/ui";

export function NewDeckButton() {
  useLocale();
  const router = useRouter();
  const [title, setTitle] = useState("");
  const create = trpc.decks.create.useMutation({
    onSuccess: (deck) => router.push(`/decks/${deck.id}`),
  });

  const onSubmit = (e: SyntheticEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (trimmed) create.mutate({ title: trimmed });
  };

  return (
    <form onSubmit={onSubmit} className="flex gap-2">
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={DECK_TITLE_MAX_LENGTH}
        placeholder={t("decks.new_placeholder")}
        className="rounded border px-3 py-1"
      />
      <button
        type="submit"
        disabled={create.isPending || !title.trim()}
        className="rounded bg-gray-100 px-3 py-1 text-gray-900 disabled:opacity-50"
      >
        {t("decks.create")}
      </button>
    </form>
  );
}
