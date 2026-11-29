"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { trpc } from "@/lib/trpc";

export function NewDeckButton() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const create = trpc.decks.create.useMutation({
    onSuccess: (deck) => router.push(`/decks/${deck.id}`),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (trimmed) create.mutate({ title: trimmed });
  };

  return (
    <form onSubmit={onSubmit} className="flex gap-2">
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="New deck title"
        className="rounded border px-3 py-1"
      />
      <button
        type="submit"
        disabled={create.isPending || !title.trim()}
        className="rounded bg-gray-900 px-3 py-1 text-white disabled:opacity-50"
      >
        Create deck
      </button>
    </form>
  );
}
