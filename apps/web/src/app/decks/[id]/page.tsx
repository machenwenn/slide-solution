"use client";

import Link from "next/link";
import { use, useState } from "react";
import { t, SLIDE_TYPES } from "@slide-solution/shared";
import { getSlideComponents, type EditorSlide } from "@/components/slides";
import { StartLiveButton } from "@/components/start-live-button";
import { trpc } from "@/lib/trpc";
import { useLocale } from "@slide-solution/ui";

type DeckSlide = EditorSlide;

export default function DeckEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  useLocale();
  const { id } = use(params);
  const utils = trpc.useUtils();
  const deckQuery = trpc.decks.get.useQuery({ id });
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const addSlide = trpc.decks.addSlide.useMutation({
    onSuccess: () => utils.decks.get.invalidate({ id }),
  });
  const deleteSlide = trpc.decks.deleteSlide.useMutation({
    onSuccess: () => utils.decks.get.invalidate({ id }),
  });
  const moveSlide = trpc.decks.moveSlide.useMutation({
    onSuccess: () => utils.decks.get.invalidate({ id }),
  });

  if (deckQuery.isLoading) {
    return <main className="p-8">{t("editor.loading_deck")}</main>;
  }
  if (deckQuery.error || !deckQuery.data) {
    return (
      <main className="p-8">
        <p className="text-red-400">
          {deckQuery.error?.message ?? t("decks.not_found")}
        </p>
        <p className="mt-2">
          <Link href="/decks" className="underline">
            {t("decks.back")}
          </Link>
        </p>
      </main>
    );
  }

  const deck = deckQuery.data;
  const slides = deck.slides as DeckSlide[];
  const selected = slides.find((s) => s.id === selectedId) ?? slides[0] ?? null;

  return (
    <main className="mx-auto max-w-4xl p-4 sm:p-8">
      <p className="text-sm text-gray-400">
        <Link href="/decks" className="underline">
          {t("editor.my_decks")}
        </Link>
      </p>
      <div className="mt-1 flex items-center gap-3">
        <h1 className="text-2xl font-bold">{deck.title}</h1>
        <StartLiveButton deckId={id} />
      </div>

      <div className="mt-2 flex gap-2">
        {SLIDE_TYPES.map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => addSlide.mutate({ id, type: st })}
            disabled={addSlide.isPending}
            className="rounded border px-3 py-1 capitalize disabled:opacity-50"
          >
            {t("editor.add_slide", { type: st })}
          </button>
        ))}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-[16rem_1fr]">
        <ul className="flex flex-col gap-1">
          {slides.map((slide, index) => (
            <li
              key={slide.id}
              className={`rounded border p-2 text-sm ${
                selected?.id === slide.id ? "bg-gray-800" : ""
              }`}
            >
              <button
                type="button"
                onClick={() => setSelectedId(slide.id)}
                className="block w-full text-left"
              >
                {t("editor.slide_item", { position: index + 1, title: slide.data.title || slide.type })}
              </button>
              <div className="mt-1 flex gap-1 text-xs">
                <button
                  type="button"
                  disabled={index === 0}
                  onClick={() =>
                    moveSlide.mutate({
                      deckId: id,
                      slideId: slide.id,
                      toIndex: index - 1,
                    })
                  }
                  className="rounded border px-1 disabled:opacity-30"
                >
                  {t("editor.up")}
                </button>
                <button
                  type="button"
                  disabled={index === slides.length - 1}
                  onClick={() =>
                    moveSlide.mutate({
                      deckId: id,
                      slideId: slide.id,
                      toIndex: index + 1,
                    })
                  }
                  className="rounded border px-1 disabled:opacity-30"
                >
                  {t("editor.down")}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    deleteSlide.mutate({ deckId: id, slideId: slide.id })
                  }
                  className="rounded border px-1 text-red-400"
                >
                  {t("editor.delete")}
                </button>
              </div>
            </li>
          ))}
          {slides.length === 0 && (
            <li className="text-sm text-gray-400">{t("editor.no_slides")}</li>
          )}
        </ul>

        {selected ? (
          <SlideEditor key={selected.id} deckId={id} slide={selected} />
        ) : (
          <p className="text-gray-400">{t("editor.select_slide")}</p>
        )}
      </div>
    </main>
  );
}

// The editor form is slide-type specific and lives in components/slides/<type>.tsx;
// this page only dispatches through the registry.
function SlideEditor({ deckId, slide }: { deckId: string; slide: DeckSlide }) {
  const components = getSlideComponents(slide.type);
  if (!components) {
    return <p className="text-gray-400">Unsupported slide type: {slide.type}</p>;
  }
  return <components.editor deckId={deckId} slide={slide} />;
}

