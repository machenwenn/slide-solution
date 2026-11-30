"use client";

import Link from "next/link";
import { use, useState } from "react";
import { t, SLIDE_TYPES, type SlideData } from "@slide-solution/shared";
import { StartLiveButton } from "@/components/start-live-button";
import { trpc } from "@/lib/trpc";

type DeckSlide = {
  id: string;
  position: number;
  type: string;
  timerSeconds: number | null;
  data: SlideData;
};

export default function DeckEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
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
    return <main className="p-8">Loading deck…</main>;
  }
  if (deckQuery.error || !deckQuery.data) {
    return (
      <main className="p-8">
        <p className="text-red-600">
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
      <p className="text-sm text-gray-600">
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
                selected?.id === slide.id ? "bg-gray-200" : ""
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
                  className="rounded border px-1 text-red-600"
                >
                  {t("editor.delete")}
                </button>
              </div>
            </li>
          ))}
          {slides.length === 0 && (
            <li className="text-sm text-gray-500">{t("editor.no_slides")}</li>
          )}
        </ul>

        {selected ? (
          <SlideForm key={selected.id} deckId={id} slide={selected} />
        ) : (
          <p className="text-gray-500">{t("editor.select_slide")}</p>
        )}
      </div>
    </main>
  );
}

function SlideForm({ deckId, slide }: { deckId: string; slide: DeckSlide }) {
  const utils = trpc.useUtils();
  const data = slide.data;
  const [title, setTitle] = useState(data.title);
  // Empty field means "no timer" (null in DB); the 10s default only applies
  // when a slide is created, never when an existing null timer is reopened.
  const [timer, setTimer] = useState(
    slide.timerSeconds === null ? "" : String(slide.timerSeconds),
  );
  const [question, setQuestion] = useState(
    data.type === "quiz" || data.type === "poll" ? data.question : "",
  );
  const [options, setOptions] = useState<string[]>(
    data.type === "quiz" || data.type === "poll" ? [...data.options] : ["", ""],
  );
  const [correctIndex, setCorrectIndex] = useState(
    data.type === "quiz" ? data.correctIndex : 0,
  );
  const [body, setBody] = useState(data.type === "content" ? data.body : "");
  const [prompt, setPrompt] = useState(
    data.type === "wordcloud" || data.type === "opentext" ? data.prompt : "",
  );

  const update = trpc.decks.updateSlide.useMutation({
    onSuccess: () => utils.decks.get.invalidate({ id: deckId }),
  });

  const maxOptions = data.type === "poll" ? 8 : 4;

  const save = () => {
    let next: SlideData;
    switch (data.type) {
      case "quiz":
        next = { type: "quiz", title, question, options, correctIndex };
        break;
      case "poll":
        next = { type: "poll", title, question, options };
        break;
      case "content":
        next = { type: "content", title, body };
        break;
      case "wordcloud":
        next = { type: "wordcloud", title, prompt };
        break;
      case "opentext":
        next = { type: "opentext", title, prompt };
        break;
      case "spinner":
        next = { type: "spinner", title };
        break;
    }
    update.mutate({
      deckId,
      slideId: slide.id,
      data: next,
      timerSeconds: timer === "" ? null : Number(timer),
    });
  };

  return (
    <div className="flex flex-col gap-3 rounded border p-4">
      <div className="text-sm font-semibold capitalize">{t("editor.slide_type", { type: slide.type })}</div>
      <label className="flex flex-col gap-1 text-sm">
        {t("editor.title")}
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="rounded border px-2 py-1"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("editor.timer")}
        <input
          value={timer}
          onChange={(e) => setTimer(e.target.value)}
          inputMode="numeric"
          placeholder={t("editor.timer_placeholder")}
          className="w-32 rounded border px-2 py-1"
        />
      </label>

      {(data.type === "quiz" || data.type === "poll") && (
        <>
          <label className="flex flex-col gap-1 text-sm">
            {data.type === "quiz" ? t("editor.question") : t("editor.poll_question")}
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="rounded border px-2 py-1"
              rows={2}
            />
          </label>
          <div className="flex flex-col gap-1 text-sm">
            {data.type === "quiz"
              ? t("editor.options_quiz")
              : t("editor.options_poll")}
            {options.map((opt, i) => (
              <div key={i} className="flex items-center gap-2">
                {data.type === "quiz" && (
                  <input
                    type="radio"
                    name="correct"
                    checked={correctIndex === i}
                    onChange={() => setCorrectIndex(i)}
                  />
                )}
                <input
                  value={opt}
                  onChange={(e) => {
                    const next = [...options];
                    next[i] = e.target.value;
                    setOptions(next);
                  }}
                  className="flex-1 rounded border px-2 py-1"
                />
                <button
                  type="button"
                  disabled={options.length <= 2}
                  onClick={() => {
                    const next = options.filter((_, j) => j !== i);
                    setOptions(next);
                    if (correctIndex >= next.length) setCorrectIndex(0);
                  }}
                  className="rounded border px-1 text-red-600 disabled:opacity-30"
                >
                  x
                </button>
              </div>
            ))}
            <button
              type="button"
              disabled={options.length >= maxOptions}
              onClick={() => setOptions([...options, ""])}
              className="self-start rounded border px-2 py-1 text-xs disabled:opacity-30"
            >
              {t("editor.add_option")}
            </button>
          </div>
        </>
      )}

      {data.type === "content" && (
        <label className="flex flex-col gap-1 text-sm">
          {t("editor.body")}
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="rounded border px-2 py-1"
            rows={6}
          />
        </label>
      )}

      {(data.type === "wordcloud" || data.type === "opentext") && (
        <label className="flex flex-col gap-1 text-sm">
          {t("editor.prompt")}
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            className="rounded border px-2 py-1"
            rows={2}
          />
        </label>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={save}
          disabled={update.isPending}
          className="rounded bg-gray-900 px-3 py-1 text-white disabled:opacity-50"
        >
          {t("editor.save")}
        </button>
        {update.error && (
          <span className="text-sm text-red-600">{update.error.message}</span>
        )}
        {update.isSuccess && <span className="text-sm text-green-700">Saved</span>}
      </div>
    </div>
  );
}
