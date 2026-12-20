"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { DECK_TITLE_MAX_LENGTH, slideCategory, slideDisplayTitle, t, SLIDE_TYPES, type SlideCategory, type SlideTypeName } from "@slide-solution/shared";
import { getSlideComponents, type EditorSlide } from "@/components/slides";
import { optionColor } from "@/components/slides/option-colors";
import { trpc } from "@/lib/trpc";
import { useLocale } from "@slide-solution/ui";

type DeckSlide = EditorSlide;

// Add-slide modal groups the types by their declarative category (quiz /
// content / interactive), in this display order.
const CATEGORY_ORDER: readonly SlideCategory[] = ["quiz", "content", "interactive"];

function slideTypesByCategory(category: SlideCategory): readonly SlideTypeName[] {
  return SLIDE_TYPES.filter((st) => slideCategory(st) === category);
}

// Labels are explicit (t() is typed on literal keys, no dynamic key lookup).
function categoryLabels(): Record<SlideCategory, string> {
  return {
    quiz: t("editor.group_quiz"),
    content: t("editor.group_content"),
    interactive: t("editor.group_interactive"),
  };
}

export default function DeckEditor({ id }: { id: string }) {
  useLocale();
  const utils = trpc.useUtils();
  const deckQuery = trpc.decks.get.useQuery({ id });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [showAddModal, setShowAddModal] = useState(false);
  const categoryLabelsMap = categoryLabels();

  const addSlide = trpc.decks.addSlide.useMutation({
    onSuccess: () => utils.decks.get.invalidate({ id }),
  });
  const deleteSlide = trpc.decks.deleteSlide.useMutation({
    onSuccess: () => utils.decks.get.invalidate({ id }),
  });
  const moveSlide = trpc.decks.moveSlide.useMutation({
    onSuccess: () => utils.decks.get.invalidate({ id }),
  });
  const rename = trpc.decks.rename.useMutation({
    onSuccess: () => utils.decks.get.invalidate({ id }),
  });

  // Close the add-slide modal with Escape.
  useEffect(() => {
    if (!showAddModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowAddModal(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showAddModal]);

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

  // Title edits save on blur only: no save button, no Enter handling.
  const startEditTitle = () => {
    setTitleDraft(deck.title);
    setEditingTitle(true);
  };
  const saveTitle = () => {
    const title = titleDraft.trim();
    setEditingTitle(false);
    if (title && title !== deck.title) rename.mutate({ id, title });
  };

  return (
    <main className="flex min-h-screen flex-col p-4 sm:p-8">
      {/* Left column: editable deck title, add-slide button, then the slide
          list (scrollable, thin separator with the right part). Right column:
          preview + editor for the selected slide. */}
      <div className="grid flex-1 grid-cols-1 gap-4 md:grid-cols-[1fr_2fr]">
        <aside className="flex min-h-0 flex-col gap-2 border-gray-800 md:border-r md:pr-4">
          {editingTitle ? (
            <input
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={saveTitle}
              maxLength={DECK_TITLE_MAX_LENGTH}
              aria-label={t("editor.title")}
              className="w-full rounded border border-gray-700 bg-gray-900 px-2 py-1 text-xl font-bold"
            />
          ) : (
            <button
              type="button"
              onClick={startEditTitle}
              title={t("editor.title")}
              className="block w-full truncate text-left text-xl font-bold hover:text-indigo-400"
            >
              {deck.title}
            </button>
          )}
          <div>
            <button
              type="button"
              onClick={() => setShowAddModal(true)}
              className="rounded border border-gray-700 px-3 py-1 text-sm hover:bg-gray-800"
            >
              {t("editor.add_slide_button")}
            </button>
          </div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
            {t("editor.slides")}
          </h2>
          <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-1">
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
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">
                      {t("editor.slide_item", { position: index + 1, title: slideDisplayTitle(slide.data) })}
                    </span>
                    <span className="shrink-0 rounded border border-gray-700 px-1 text-xs capitalize text-gray-400">
                      {slide.type}
                    </span>
                  </span>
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
          {selected ? (
            <SlideEditor key={selected.id} deckId={id} slide={selected} />
          ) : (
            <p className="text-gray-400">{t("editor.select_slide")}</p>
          )}
        </section>
      </div>

      {showAddModal && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setShowAddModal(false)}
        >
          <div
            className="w-full max-w-sm rounded border border-gray-700 bg-gray-900 p-4 shadow-lg shadow-black/50"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={t("editor.slide_types")}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-400">
                {t("editor.slide_types")}
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label={t("editor.close")}
                className="rounded border border-gray-700 px-2 py-1 hover:bg-gray-800"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  className="h-4 w-4"
                  aria-hidden="true"
                >
                  <path d="M18 6L6 18" />
                  <path d="M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="mt-3 flex flex-col gap-3">
              {CATEGORY_ORDER.map((category) => (
                <section key={category}>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                    {categoryLabelsMap[category]}
                  </h3>
                  <ul className="mt-1 flex flex-col gap-2">
                    {slideTypesByCategory(category).map((st) => (
                      <li
                        key={st}
                        className="flex items-center justify-between rounded border border-gray-800 px-3 py-2"
                      >
                        <span className="capitalize">{st}</span>
                        <button
                          type="button"
                          disabled={addSlide.isPending}
                          onClick={() => {
                            addSlide.mutate({ id, type: st });
                            setShowAddModal(false);
                          }}
                          className="rounded border border-gray-700 px-2 py-1 text-sm disabled:opacity-50"
                        >
                          {t("editor.add_slide", { type: st })}
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </div>
        </div>
      )}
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
      <h3 className="mt-2 text-xl font-bold">{slideDisplayTitle(d)}</h3>
      {"question" in d && <p className="mt-1 text-gray-300">{d.question}</p>}
      {"prompt" in d && <p className="mt-1 text-gray-300">{d.prompt}</p>}
      {"body" in d && d.body && (
        <p className="mt-1 whitespace-pre-wrap text-gray-300">{d.body}</p>
      )}
      {"statements" in d && (
        <div className="mt-2">
          <p className="text-sm text-gray-400">{t("editor.statements")}</p>
          <ol className="mt-1 flex flex-col gap-1">
            {d.statements.map((statement, i) => (
              <li key={i} className="rounded border px-2 py-1">
                {i + 1}. {statement}
              </li>
            ))}
          </ol>
        </div>
      )}
      {"pairs" in d && (
        <div className="mt-2">
          <p className="text-sm text-gray-400">{t("editor.pairs")}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {d.pairs.map((pair, i) => (
              <li key={i} className="rounded border px-2 py-1">
                <span className="font-semibold">{pair.prompt}</span>
                <span className="mx-1 text-gray-400">→</span>
                <span>{pair.answer}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {"acceptedAnswers" in d && (
        <div className="mt-2">
          <p className="text-sm text-gray-400">{t("editor.accepted_answers")}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {d.acceptedAnswers.map((answer, i) => (
              <li key={i} className="rounded border px-2 py-1">
                {answer}
              </li>
            ))}
          </ul>
        </div>
      )}
      {"options" in d && (
        <div className="mt-2">
          <p className="text-sm text-gray-400">{t("editor.options")}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {d.options.map((option, i) => {
              const isCorrect = d.type === "pickanswer" && i === d.correctIndex;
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
