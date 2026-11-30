"use client";

import Link from "next/link";
import { use, useState } from "react";
import { SLIDE_TYPES, type SlideData } from "@slide-solution/shared";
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
          {deckQuery.error?.message ?? "Deck not found"}
        </p>
        <p className="mt-2">
          <Link href="/decks" className="underline">
            Back to my decks
          </Link>
        </p>
      </main>
    );
  }

  const deck = deckQuery.data;
  const slides = deck.slides as DeckSlide[];
  const selected = slides.find((s) => s.id === selectedId) ?? slides[0] ?? null;

  return (
    <main className="mx-auto max-w-4xl p-8">
      <p className="text-sm text-gray-600">
        <Link href="/decks" className="underline">
          My decks
        </Link>
      </p>
      <div className="mt-1 flex items-center gap-3">
        <h1 className="text-2xl font-bold">{deck.title}</h1>
        <StartLiveButton deckId={id} />
      </div>

      <div className="mt-2 flex gap-2">
        {SLIDE_TYPES.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => addSlide.mutate({ id, type: t })}
            disabled={addSlide.isPending}
            className="rounded border px-3 py-1 capitalize disabled:opacity-50"
          >
            Add {t} slide
          </button>
        ))}
      </div>

      <div className="mt-4 grid grid-cols-[16rem_1fr] gap-4">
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
                {index + 1}. {slide.data.title || slide.type}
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
                  Up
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
                  Down
                </button>
                <button
                  type="button"
                  onClick={() =>
                    deleteSlide.mutate({ deckId: id, slideId: slide.id })
                  }
                  className="rounded border px-1 text-red-600"
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
          {slides.length === 0 && (
            <li className="text-sm text-gray-500">No slides yet.</li>
          )}
        </ul>

        {selected ? (
          <SlideForm key={selected.id} deckId={id} slide={selected} />
        ) : (
          <p className="text-gray-500">Select a slide or add one.</p>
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
      <div className="text-sm font-semibold capitalize">{slide.type} slide</div>
      <label className="flex flex-col gap-1 text-sm">
        Title
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="rounded border px-2 py-1"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Timer (seconds, 5–300, empty = none)
        <input
          value={timer}
          onChange={(e) => setTimer(e.target.value)}
          inputMode="numeric"
          placeholder="none"
          className="w-32 rounded border px-2 py-1"
        />
      </label>

      {(data.type === "quiz" || data.type === "poll") && (
        <>
          <label className="flex flex-col gap-1 text-sm">
            {data.type === "quiz" ? "Question" : "Poll question"}
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="rounded border px-2 py-1"
              rows={2}
            />
          </label>
          <div className="flex flex-col gap-1 text-sm">
            {data.type === "quiz"
              ? "Options (2–4, radio = correct answer)"
              : "Options (2–8)"}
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
              Add option
            </button>
          </div>
        </>
      )}

      {data.type === "content" && (
        <label className="flex flex-col gap-1 text-sm">
          Body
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
          Prompt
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
          Save slide
        </button>
        {update.error && (
          <span className="text-sm text-red-600">{update.error.message}</span>
        )}
        {update.isSuccess && <span className="text-sm text-green-700">Saved</span>}
      </div>
    </div>
  );
}
