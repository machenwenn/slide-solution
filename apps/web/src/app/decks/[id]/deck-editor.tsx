"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { DECK_TITLE_MAX_LENGTH, slideCategory, slideDisplayTitle, t, SLIDE_TYPES, type SlideCategory, type SlideTypeName } from "@slide-solution/shared";
import { getSlideComponents, type EditorSlide } from "@/components/slides";
import { optionColor } from "@/components/slides/option-colors";
import { trpc } from "@/lib/trpc";
import { Badge, Button, Card, useLocale } from "@slide-solution/ui";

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
  // Focus management for the add-slide modal (WCAG 2.2): move focus into the
  // dialog on open, restore it to the trigger on close.
  const addSlideTriggerRef = useRef<HTMLButtonElement>(null);
  const addModalRef = useRef<HTMLDivElement>(null);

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

  // Close the add-slide modal with Escape; focus moves into the dialog on
  // open and returns to the trigger on close.
  useEffect(() => {
    if (!showAddModal) return;
    const trigger = addSlideTriggerRef.current;
    addModalRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowAddModal(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      trigger?.focus();
    };
  }, [showAddModal]);

  if (deckQuery.isLoading) {
    return <main className="min-h-screen bg-canvas p-8 text-ink">{t("editor.loading_deck")}</main>;
  }
  if (deckQuery.error || !deckQuery.data) {
    return (
      <main className="min-h-screen bg-canvas p-8 text-ink">
        <p className="text-danger">
          {deckQuery.error?.message ?? t("decks.not_found")}
        </p>
        <p className="mt-2">
          <Link href="/decks" className="text-primary underline underline-offset-2">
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
    <main className="flex min-h-screen flex-col bg-canvas p-4 text-ink sm:p-8">
      {/* Left column: editable deck title, add-slide button, then the slide
          list (scrollable, thin separator with the right part). Right column:
          preview + editor for the selected slide. */}
      <div className="grid flex-1 grid-cols-1 gap-4 md:grid-cols-[1fr_2fr]">
        <aside className="flex min-h-0 flex-col gap-2 border-line md:border-r md:pr-4">
          {editingTitle ? (
            <input
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={saveTitle}
              maxLength={DECK_TITLE_MAX_LENGTH}
              aria-label={t("editor.title")}
              className="w-full rounded-control border border-line-strong bg-surface px-2 py-1 text-xl font-bold text-ink"
            />
          ) : (
            <button
              type="button"
              onClick={startEditTitle}
              title={t("editor.title")}
              className="block w-full truncate text-left text-xl font-bold text-ink transition-colors duration-fast hover:text-primary"
            >
              {deck.title}
            </button>
          )}
          <div>
            <div>
              <Button type="button" ref={addSlideTriggerRef} onClick={() => setShowAddModal(true)}>
                {t("editor.add_slide_button")}
              </Button>
            </div>
          </div>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-muted">
            {t("editor.slides")}
          </h2>
          <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-1">
            {slides.map((slide, index) => (
              <li
                key={slide.id}
                className={`rounded-control border p-2 text-sm ${
                  selected?.id === slide.id
                    ? "border-primary bg-primary-soft"
                    : "border-line bg-surface"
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
                    <Badge tone={selected?.id === slide.id ? "primary" : "neutral"} className="capitalize">
                      {slide.type}
                    </Badge>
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
                    className="rounded-control border border-line-strong px-1 text-ink-muted transition-colors duration-fast hover:bg-surface-muted disabled:opacity-30"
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
                    className="rounded-control border border-line-strong px-1 text-ink-muted transition-colors duration-fast hover:bg-surface-muted disabled:opacity-30"
                  >
                    {t("editor.down")}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      deleteSlide.mutate({ deckId: id, slideId: slide.id })
                    }
                    className="rounded-control border border-line-strong px-1 text-danger transition-colors duration-fast hover:bg-danger/10"
                  >
                    {t("editor.delete")}
                  </button>
                </div>
              </li>
            ))}
            {slides.length === 0 && (
              <li className="text-sm text-ink-muted">{t("editor.no_slides")}</li>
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
            <p className="text-ink-muted">{t("editor.select_slide")}</p>
          )}
        </section>
      </div>

      {showAddModal && (
        <div
          className="fixed inset-0 z-30 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setShowAddModal(false)}
        >
          <div
            ref={addModalRef}
            tabIndex={-1}
            className="w-full max-w-md rounded-card border border-line bg-surface p-6 text-ink shadow-raised focus:outline-none"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={t("editor.slide_types")}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-muted">
                {t("editor.slide_types")}
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label={t("editor.close")}
                className="rounded-control border border-line-strong px-2 py-1 text-ink transition-colors duration-fast hover:bg-surface-muted"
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
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                    {categoryLabelsMap[category]}
                  </h3>
                  <ul className="mt-1 flex flex-col gap-2">
                    {slideTypesByCategory(category).map((st) => (
                      <li
                        key={st}
                        className="flex items-center justify-between rounded-control border border-line bg-surface px-3 py-2"
                      >
                        <span className="capitalize">{st}</span>
                        <button
                          type="button"
                          disabled={addSlide.isPending}
                          onClick={() => {
                            addSlide.mutate({ id, type: st });
                            setShowAddModal(false);
                          }}
                          className="rounded-pill border border-primary px-2 py-1 text-sm text-primary transition-colors duration-fast hover:bg-primary-soft disabled:opacity-50"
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
    <Card>
      <h2 className="text-sm font-semibold uppercase tracking-wide text-ink-muted">
        {t("editor.preview")}
      </h2>
      <div className="mt-2 flex items-center gap-2 text-sm text-ink-muted">
        <span className="font-mono tabular-nums">#{position}</span>
        <Badge tone="primary" className="capitalize">{slide.type}</Badge>
        {slide.timerSeconds !== null && (
          <span className="font-mono">{slide.timerSeconds}s</span>
        )}
      </div>
      <h3 className="mt-2 text-xl font-bold text-ink">{slideDisplayTitle(d)}</h3>
      {"question" in d && <p className="mt-1 text-ink">{d.question}</p>}
      {"prompt" in d && <p className="mt-1 text-ink">{d.prompt}</p>}
      {"body" in d && d.body && (
        <p className="mt-1 whitespace-pre-wrap text-ink">{d.body}</p>
      )}
      {"statements" in d && (
        <div className="mt-2">
          <p className="text-sm text-ink-muted">{t("editor.statements")}</p>
          <ol className="mt-1 flex flex-col gap-1">
            {d.statements.map((statement, i) => (
              <li key={i} className="rounded-control border border-line bg-surface px-2 py-1">
                {i + 1}. {statement}
              </li>
            ))}
          </ol>
        </div>
      )}
      {"pairs" in d && (
        <div className="mt-2">
          <p className="text-sm text-ink-muted">{t("editor.pairs")}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {d.pairs.map((pair, i) => (
              <li key={i} className="rounded-control border border-line bg-surface px-2 py-1">
                <span className="font-semibold">{pair.prompt}</span>
                <span className="mx-1 text-ink-muted">→</span>
                <span>{pair.answer}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {"acceptedAnswers" in d && (
        <div className="mt-2">
          <p className="text-sm text-ink-muted">{t("editor.accepted_answers")}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {d.acceptedAnswers.map((answer, i) => (
              <li key={i} className="rounded-control border border-line bg-surface px-2 py-1">
                {answer}
              </li>
            ))}
          </ul>
        </div>
      )}
      {"options" in d && (
        <div className="mt-2">
          <p className="text-sm text-ink-muted">{t("editor.options")}</p>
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
    </Card>
  );
}

// The editor form is slide-type specific and lives in components/slides/<type>.tsx;
// this page only dispatches through the registry.
function SlideEditor({ deckId, slide }: { deckId: string; slide: DeckSlide }) {
  const components = getSlideComponents(slide.type);
  if (!components) {
    return <p className="text-ink-muted">Unsupported slide type: {slide.type}</p>;
  }
  return <components.editor deckId={deckId} slide={slide} />;
}
