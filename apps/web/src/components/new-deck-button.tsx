"use client";

import { DECK_TITLE_MAX_LENGTH, t } from "@slide-solution/shared";

import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";
import { trpc } from "@/lib/trpc";
import { Button, Input, useLocale } from "@slide-solution/ui";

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
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        maxLength={DECK_TITLE_MAX_LENGTH}
        placeholder={t("decks.new_placeholder")}
        aria-label={t("decks.new_placeholder")}
        className="w-56"
      />
      <Button type="submit" loading={create.isPending} disabled={!title.trim()}>
        {t("decks.create")}
      </Button>
    </form>
  );
}

export function DeleteDeckButton({ id, title }: { id: string; title: string }) {
  useLocale();
  const router = useRouter();
  const remove = trpc.decks.delete.useMutation({ onSuccess: () => router.refresh() });
  const label = t("editor.delete") + " “" + title + "”";
  return (
    <div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-danger hover:bg-danger/10 hover:text-danger"
        aria-label={label}
        disabled={remove.isPending || remove.isSuccess}
        onClick={() => {
          if (window.confirm(label + "?")) remove.mutate({ id });
        }}
      >
        {t("editor.delete")}
      </Button>
      {remove.error && (
        <p role="alert" className="text-sm text-danger">
          {remove.error.message}
        </p>
      )}
    </div>
  );
}
