"use client";

import Link from "next/link";
import { use, useState } from "react";
import { t, SLIDE_TYPES } from "@slide-solution/shared";
import { getSlideComponents, type EditorSlide } from "@/components/slides";
import { optionColor } from "@/components/slides/option-colors";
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
    <main className="flex min-h-screen flex-col p-4 sm:p-8">
      <p className="text-sm text-gray-400">
        <Link href="/decks" className="underline">
          {t("editor.my_decks")}
        </Link>
      </p>
      <div className="mt-1 flex items-center gap-3">
        <h1 className="text-2xl font-bold">{deck.title}</h1>
        <StartLiveButton deckId={id} />
      </div>

      {/* Left column: the slide list, top to bottom (1/3 of the width on md+,
          within the 1/5–2/5 band). Right column: preview + slide-type table +
          editor for the selected slide. */}
      <div className="mt-4 grid flex-1 grid-cols-1 gap-4 md:grid-cols-[1fr_2fr]">
        <aside className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
            {t("editor.slides")}
          </h2>
          <ul className="flex flex-col gap-1">
            {slides.map((slide, index) => (
              <li
                key={slide.id}
                className={`rounded border p-2 text-sm ${
                  selected?.id === slide.id ? "border-indigo-500 bg-gray-800" : "border-gray-800"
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
                    className="rounded border border-gray-700 px-1 disabled:opacity-30"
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
                    className="rounded border border-gray-700 px-1 disabled:opacity-30"
                  >
                    {t("editor.down")}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      deleteSlide.mutate({ deckId: id, slideId: slide.id })
                    }
                    className="rounded border border-gray-700 px-1 text-red-400"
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
        </aside>

        <section className="flex min-w-0 flex-col gap-4">
          {selected && (
            <SlidePreview
              slide={selected}
              position={slides.findIndex((s) => s.id === selected.id) + 1}
            />
          )}

          {/* The slide-type table is always visible: with an empty deck there
              is no selected slide, and this table is the only way to add the
              first one. */}
          <div>
                <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
                  {t("editor.slide_types")}
                </h2>
                <table className="mt-2 w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-gray-800 text-left text-gray-400">
                      <th className="px-2 py-1 font-medium">{t("editor.type")}</th>
                      <th className="px-2 py-1" />
                    </tr>
                  </thead>
                  <tbody>
                    {SLIDE_TYPES.map((st) => (
                      <tr key={st} className="border-b border-gray-800">
                        <td className="px-2 py-1 capitalize">{st}</td>
                        <td className="px-2 py-1 text-right">
                          <button
                            type="button"
                            onClick={() => addSlide.mutate({ id, type: st })}
                            disabled={addSlide.isPending}
                            className="rounded border border-gray-700 px-2 py-1 disabled:opacity-50"
                          >
                            {t("editor.add")}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
          </div>

          {selected ? (
            <SlideEditor key={selected.id} deckId={id} slide={selected} />
          ) : (
            <p className="text-gray-400">{t("editor.select_slide")}</p>
          )}
        </section>
      </div>
    </main>
  );
}

// Read-only summary of the selected slide's content, shown above the editor.
function SlidePreview({ slide, position }: { slide: DeckSlide; position: number }) {
  const d = slide.data;
  return (
    <div className="rounded border border-gray-800 bg-gray-900 p-4">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
        {t("editor.preview")}
      </h2>
      <div className="mt-2 flex items-center gap-2 text-sm text-gray-400">
        <span className="font-mono">#{position}</span>
        <span className="rounded border border-gray-700 px-1 capitalize">{slide.type}</span>
        {slide.timerSeconds !== null && (
          <span className="font-mono">{slide.timerSeconds}s</span>
        )}
      </div>
      <h3 className="mt-2 text-xl font-bold">{d.title || t("editor.untitled")}</h3>
      {"question" in d && <p className="mt-1 text-gray-300">{d.question}</p>}
      {"prompt" in d && <p className="mt-1 text-gray-300">{d.prompt}</p>}
      {"body" in d && d.body && (
        <p className="mt-1 whitespace-pre-wrap text-gray-300">{d.body}</p>
      )}
      {"options" in d && (
        <div className="mt-2">
          <p className="text-sm text-gray-400">{t("editor.options")}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {d.options.map((option, i) => {
              const isCorrect = d.type === "quiz" && i === d.correctIndex;
              return (
                <li
                  key={i}
                  className={`rounded border px-2 py-1 ${optionColor(i).box}`}
                >
                  {option}
                  {isCorrect && " ✓"}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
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

