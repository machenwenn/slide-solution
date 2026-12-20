"use client";

import { useRef, useState } from "react";

import {
  MATCH_PAIRS_MAX_PAIRS,
  MATCH_PAIRS_MIN_PAIRS,
  placeMatch,
  t,
  tPlural,
  type MatchPair,
  type MatchPairsAggregate,
  type MatchPairsSlideData,
} from "@slide-solution/shared";

import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";

import { shuffleIndexes } from "./shared";

import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

type Pair = MatchPair;

function MatchPairsEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const data = slide.data as MatchPairsSlideData;
  const [question, setQuestion] = useState(data.question);
  const [pairs, setPairs] = useState<Pair[]>(data.pairs.map((p) => ({ ...p })));
  const setPair = (i: number, field: keyof Pair, value: string) => {
    const next = pairs.map((p, j) => (j === i ? { ...p, [field]: value } : p));
    setPairs(next);
  };
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon
        editor={editor}
        showTitle={false}
        onSave={() => editor.save({ type: "matchpairs", question, pairs })}
      >
        <label className="flex flex-col gap-1 text-sm">
          {t("editor.question")}
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="rounded border px-2 py-1"
            rows={2}
          />
        </label>
        <div className="flex flex-col gap-1 text-sm">
          {t("editor.pairs")}
          {pairs.map((pair, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                value={pair.prompt}
                placeholder={t("editor.prompt")}
                onChange={(e) => setPair(i, "prompt", e.target.value)}
                className="flex-1 rounded border px-2 py-1"
              />
              <input
                value={pair.answer}
                placeholder={t("editor.answer")}
                onChange={(e) => setPair(i, "answer", e.target.value)}
                className="flex-1 rounded border px-2 py-1"
              />
              <button
                type="button"
                disabled={pairs.length <= MATCH_PAIRS_MIN_PAIRS}
                onClick={() => setPairs(pairs.filter((_, j) => j !== i))}
                className="rounded border px-1 text-red-400 disabled:opacity-30"
              >
                x
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={pairs.length >= MATCH_PAIRS_MAX_PAIRS}
            onClick={() => setPairs([...pairs, { prompt: "", answer: "" }])}
            className="self-start rounded border px-2 py-1 text-xs disabled:opacity-30"
          >
            {t("editor.add_pair")}
          </button>
        </div>
      </EditorCommon>
    </SlideEditorFrame>
  );
}

function matchPairsAggregate(results: SlideViewProps["results"]): MatchPairsAggregate | null {
  return results?.aggregate?.type === "matchpairs" ? results.aggregate : null;
}

/** Pre-reveal masked shape: separate prompt and (shuffled) answer lists. */
function promptsOf(slide: SlideViewProps["slide"]): string[] {
  const data = slide.data as { prompts?: unknown };
  return Array.isArray(data.prompts) ? (data.prompts as string[]) : [];
}

function answersOf(slide: SlideViewProps["slide"]): string[] {
  const data = slide.data as { answers?: unknown };
  return Array.isArray(data.answers) ? (data.answers as string[]) : [];
}

/** Reveal-phase shape: full pairs (answer key). */
function pairsOf(slide: SlideViewProps["slide"]): Pair[] {
  const data = slide.data as { pairs?: unknown };
  return Array.isArray(data.pairs) ? (data.pairs as Pair[]) : [];
}

function MatchPairsProjector({ slide, phase, results }: SlideViewProps) {
  const mp = slide.data as MatchPairsSlideData;
  const agg = matchPairsAggregate(results);
  if (phase === "reveal" && agg) {
    const pairs = pairsOf(slide);
    return (
      <>
        <h1 className="text-3xl font-bold sm:text-5xl">{mp.question}</h1>
        <p className="mt-6 text-2xl">
          {tPlural("play.correct_count", agg.correctCount)} / {agg.total}
        </p>
        <ul className="mt-4 flex w-full max-w-2xl flex-col gap-2">
          {pairs.map((p, i) => (
            <li key={i} className="rounded border px-4 py-2 text-left text-xl">
              <span className="font-semibold">{p.prompt}</span>
              <span className="mx-2 text-gray-400">→</span>
              <span>{p.answer}</span>
              <span className="ml-2 text-sm text-gray-400">
                {tPlural("play.votes", agg.pairCounts[i] ?? 0)}
              </span>
            </li>
          ))}
        </ul>
      </>
    );
  }
  return (
    <>
      <h1 className="text-3xl font-bold sm:text-5xl">{mp.question}</h1>
      <div className="mt-8 grid w-full max-w-3xl grid-cols-2 gap-4">
        <ul className="flex flex-col gap-2">
          {answersOf(slide).map((a, i) => (
            <li key={i} className="rounded border px-3 py-2 text-left">{a}</li>
          ))}
        </ul>
        <ul className="flex flex-col gap-2">
          {promptsOf(slide).map((p, i) => (
            <li key={i} className="rounded border px-3 py-2 text-left">{p}</li>
          ))}
        </ul>
      </div>
    </>
  );
}

function MatchPairsPlayer({ slide, phase, results, onAnswer, answered }: SlideViewProps) {
  const mp = slide.data as MatchPairsSlideData;
  const agg = matchPairsAggregate(results);
  const prompts = promptsOf(slide);
  const answers = answersOf(slide);
  const n = answers.length;
  // Per-participant random display order of the answers (left column); the
  // payload still uses the server-masked answer indexes.
  const [answerOrder] = useState(() => shuffleIndexes(n));
  // matches[maskedAnswerIndex] = prompt index it was placed on
  const [matches, setMatches] = useState<(number | null)[]>(() => Array.from({ length: n }, () => null));
  const dragAnswer = useRef<number | null>(null);
  // Tap-to-place fallback (touch devices have no HTML5 drag): tap an answer,
  // then tap a prompt. `selected` is the armed answer.
  const [selected, setSelected] = useState<number | null>(null);
  const [hoverPrompt, setHoverPrompt] = useState<number | null>(null);
  const placeOn = (promptIndex: number, from: number) => {
    if (answered) return;
    setMatches((prev) => placeMatch(prev, from, promptIndex));
    setSelected(null);
  };
  const dropOn = (promptIndex: number) => {
    const from = dragAnswer.current;
    dragAnswer.current = null;
    if (from === null) return;
    placeOn(promptIndex, from);
  };
  const tapAnswer = (maskedIndex: number) => {
    if (answered || matches[maskedIndex] !== null) return;
    setSelected((prev) => (prev === maskedIndex ? null : maskedIndex));
  };
  const tapPrompt = (promptIndex: number) => {
    if (selected === null) return;
    placeOn(promptIndex, selected);
  };
  const complete = n > 0 && matches.every((m) => m !== null);
  if (phase === "reveal" && agg) {
    const pairs = pairsOf(slide);
    return (
      <div className="mt-6">
        <h1 className="text-xl font-bold">{mp.question}</h1>
        <p className="mt-2 text-lg">
          {tPlural("play.correct_count", agg.correctCount)} / {agg.total}
        </p>
        <ul className="mt-4 flex flex-col gap-2">
          {pairs.map((p, i) => (
            <li key={i} className="rounded border p-3 text-left">
              <span className="font-semibold">{p.prompt}</span>
              <span className="mx-1 text-gray-400">→</span>
              <span>{p.answer}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  // promptIndex -> masked answer index placed on it (for rendering)
  const placedOn = (promptIndex: number) => matches.findIndex((m) => m === promptIndex);
  return (
    <div className="mt-6">
      <h1 className="text-xl font-bold">{mp.question}</h1>
      <p className="mt-1 text-sm text-gray-400">{t("play.match_hint")}</p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <ul className="flex flex-col gap-2">
          {answerOrder.map((maskedIndex) => {
            const placed = matches[maskedIndex] !== null;
            const isSelected = selected === maskedIndex;
            return (
              <li
                key={maskedIndex}
                draggable={!answered && !placed}
                onDragStart={() => {
                  dragAnswer.current = maskedIndex;
                }}
                className={`rounded border px-3 py-3 text-left ${
                  placed ? "opacity-30" : "cursor-move"
                } ${isSelected ? "border-indigo-400 bg-gray-800" : ""}`}
              >
                <button
                  type="button"
                  disabled={answered || placed}
                  onClick={() => tapAnswer(maskedIndex)}
                  className="block w-full text-left"
                >
                  {answers[maskedIndex]}
                </button>
              </li>
            );
          })}
        </ul>
        <ul className="flex flex-col gap-2">
          {prompts.map((prompt, promptIndex) => {
            const placedIndex = placedOn(promptIndex);
            const highlight =
              selected !== null || hoverPrompt === promptIndex;
            return (
              <li
                key={promptIndex}
                onDragOver={(e) => {
                  e.preventDefault();
                  setHoverPrompt(promptIndex);
                }}
                onDragLeave={() => setHoverPrompt((p) => (p === promptIndex ? null : p))}
                onDrop={() => {
                  setHoverPrompt(null);
                  dropOn(promptIndex);
                }}
                className={`min-h-12 rounded border border-dashed px-3 py-2 text-left ${
                  highlight ? "border-indigo-400 bg-gray-800/60" : ""
                }`}
              >
                <button
                  type="button"
                  disabled={answered}
                  onClick={() => tapPrompt(promptIndex)}
                  className="block w-full text-left"
                >
                  <div className="font-semibold">{prompt}</div>
                </button>
                {placedIndex >= 0 && (
                  <button
                    type="button"
                    disabled={answered}
                    draggable={!answered}
                    onDragStart={() => {
                      dragAnswer.current = placedIndex;
                    }}
                    onClick={() => {
                      // tap a placed answer to send it back to the pool
                      setMatches((prev) =>
                        prev.map((m, i) => (i === placedIndex ? null : m)),
                      );
                    }}
                    className="mt-1 block cursor-move rounded bg-gray-800 px-2 py-1 text-sm"
                  >
                    {answers[placedIndex]}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <button
        type="button"
        disabled={answered || !complete}
        onClick={() => onAnswer?.({ matches: matches.map((m) => m ?? 0) })}
        className="mt-4 rounded bg-gray-100 px-3 py-3 text-gray-900 disabled:opacity-50"
      >
        {t("play.submit")}
      </button>
      {answered && <p className="mt-3 text-green-400">{t("play.answer_submitted")}</p>}
    </div>
  );
}

function MatchPairsHost({ slide }: SlideViewProps) {
  const mp = slide.data as MatchPairsSlideData;
  const pairs = pairsOf(slide);
  return (
    <div className="mt-1">
      <p>{mp.question}</p>
      {pairs.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1">
          {pairs.map((p, i) => (
            <li key={i} className="rounded border px-2 py-1 text-sm">
              <span className="font-semibold">{p.prompt}</span>
              <span className="mx-1 text-gray-400">→</span>
              <span>{p.answer}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const matchPairsSlide: SlideComponents = {
  editor: MatchPairsEditor,
  projector: MatchPairsProjector,
  player: MatchPairsPlayer,
  host: MatchPairsHost,
};
