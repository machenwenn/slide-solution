"use client";

import { useEffect, useRef, useState } from "react";

import { pointerWithin, useDraggable, useDroppable } from "@dnd-kit/core";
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
import { DndKit, DragOverlayCard } from "@slide-solution/ui";

import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";

import { shuffleIndexes } from "./shared";
import { RevealPending } from "./shared";

import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

type Pair = MatchPair;

function MatchPairsEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const { notify } = editor;
  const data = slide.data as MatchPairsSlideData;
  const [question, setQuestion] = useState(data.question);
  const [pairs, setPairs] = useState<Pair[]>(data.pairs.map((p) => ({ ...p })));
  useEffect(() => {
    notify(
      { type: "matchpairs", question, pairs },
      question.trim() !== "" && pairs.every((p) => p.prompt.trim() !== "" && p.answer.trim() !== ""),
    );
  }, [notify, question, pairs]);
  const setPair = (i: number, field: keyof Pair, value: string) => {
    const next = pairs.map((p, j) => (j === i ? { ...p, [field]: value } : p));
    setPairs(next);
  };
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon editor={editor} showTitle={false}>
        <label className="flex flex-col gap-1 text-sm">
          {t("editor.question")}
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="rounded-control border border-line-strong bg-surface px-2 py-1 text-ink"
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
                className="flex-1 rounded-control border border-line-strong bg-surface px-2 py-1 text-ink"
              />
              <input
                value={pair.answer}
                placeholder={t("editor.answer")}
                onChange={(e) => setPair(i, "answer", e.target.value)}
                className="flex-1 rounded-control border border-line-strong bg-surface px-2 py-1 text-ink"
              />
              <button
                type="button"
                disabled={pairs.length <= MATCH_PAIRS_MIN_PAIRS}
                onClick={() => setPairs(pairs.filter((_, j) => j !== i))}
                className="rounded-control border border-line-strong px-1 text-danger disabled:opacity-30"
              >
                x
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={pairs.length >= MATCH_PAIRS_MAX_PAIRS}
            onClick={() => setPairs([...pairs, { prompt: "", answer: "" }])}
            className="self-start rounded-control border border-line-strong bg-surface px-2 py-1 text-ink text-xs disabled:opacity-30"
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
              <span className="mx-2 text-ink-muted">→</span>
              <span>{p.answer}</span>
              <span className="ml-2 text-sm text-ink-muted">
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
            <li key={i} className="rounded-control border border-line-strong bg-surface px-3 py-2 text-ink text-left">{a}</li>
          ))}
        </ul>
        <ul className="flex flex-col gap-2">
          {promptsOf(slide).map((p, i) => (
            <li key={i} className="rounded-control border border-line-strong bg-surface px-3 py-2 text-ink text-left">{p}</li>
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
  // matches[maskedAnswerIndex] = prompt index it is placed on
  const [matches, setMatches] = useState<(number | null)[]>(() => Array.from({ length: n }, () => null));
  // Source of truth for the submit payload: dnd-kit keeps its document
  // listeners ~50ms after the drop, so a Submit click right after mouseup can
  // race the state update — read the ref, always in sync.
  const matchesRef = useRef<(number | null)[]>(Array.from({ length: n }, () => null));
  // Tap-to-place stays as the accessible alternative to the real drag&drop
  // (dnd-kit: PointerSensor mouse, TouchSensor hold-to-drag on touch).
  const [selected, setSelected] = useState<number | null>(null);
  const placeOn = (promptIndex: number, from: number) => {
    if (answered) return;
    const next = placeMatch(matchesRef.current, from, promptIndex);
    matchesRef.current = next;
    setMatches(next);
    setSelected(null);
  };
  const tapAnswer = (maskedIndex: number) => {
    if (answered || matches[maskedIndex] !== null) return;
    setSelected((prev) => (prev === maskedIndex ? null : maskedIndex));
  };
  const tapPrompt = (promptIndex: number) => {
    if (selected === null) return;
    placeOn(promptIndex, selected);
  };
  const unplace = (maskedIndex: number) => {
    if (answered) return;
    const next = matchesRef.current.map((m, i) => (i === maskedIndex ? null : m));
    matchesRef.current = next;
    setMatches(next);
  };
  const complete = n > 0 && matches.every((m) => m !== null);
  if (phase === "reveal") {
    if (!agg) return <RevealPending />;
    const pairs = pairsOf(slide);
    return (
      <div className="mt-6">
        <h1 className="text-xl font-bold text-ink">{mp.question}</h1>
        <p className="mt-2 text-lg text-ink">
          {tPlural("play.correct_count", agg.correctCount)} / {agg.total}
        </p>
        <ul className="mt-4 flex flex-col gap-2">
          {pairs.map((p, i) => (
            <li key={i} className="rounded-control border border-line bg-surface p-3 text-ink text-left">
              <span className="font-semibold">{p.prompt}</span>
              <span className="mx-1 text-ink-muted">→</span>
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
      <h1 className="text-xl font-bold text-ink">{mp.question}</h1>
      <p className="mt-1 text-sm text-ink-muted">{t("play.match_hint")}</p>
      <DndKit
        collisionDetection={pointerWithin}
        onDragEnd={(e) => {
          const { active, over } = e;
          if (!over || typeof over.id !== "string" || !over.id.startsWith("p")) return;
          const from = Number(String(active.id).slice(1));
          if (Number.isNaN(from)) return;
          placeOn(Number(over.id.slice(1)), from);
        }}
        overlay={(id) => <DragOverlayCard>{answers[Number(String(id).slice(1))]}</DragOverlayCard>}
      >
        <div className="mt-4 grid grid-cols-2 gap-3">
          <ul className="flex flex-col gap-2">
            {answerOrder.map((maskedIndex) =>
              matches[maskedIndex] !== null ? (
                // placed: plain static card (the draggable instance lives on
                // the prompt it was dropped on — duplicate ids would corrupt
                // dnd-kit's registry)
                <li
                  key={maskedIndex}
                  className="rounded-control border border-line-strong bg-surface px-3 py-3 text-ink text-left opacity-30"
                >
                  {answers[maskedIndex] ?? ""}
                </li>
              ) : (
                <DraggableAnswer
                  key={maskedIndex}
                  id={maskedIndex}
                  text={answers[maskedIndex] ?? ""}
                  selected={selected === maskedIndex}
                  disabled={answered}
                  onTap={() => tapAnswer(maskedIndex)}
                />
              ),
            )}
          </ul>
          <ul className="flex flex-col gap-2">
            {prompts.map((prompt, promptIndex) => {
              const placedIndex = placedOn(promptIndex);
              return (
                <DroppablePrompt
                  key={promptIndex}
                  id={promptIndex}
                  prompt={prompt}
                  placedAnswer={placedIndex >= 0 ? answers[placedIndex] ?? null : null}
                  placedIndex={placedIndex}
                  disabled={answered}
                  armed={selected !== null}
                  onTapPrompt={() => tapPrompt(promptIndex)}
                  onTapPlaced={() => placedIndex >= 0 && unplace(placedIndex)}
                />
              );
            })}
          </ul>
        </div>
      </DndKit>
      <button
        type="button"
        disabled={answered || !complete}
        onClick={() => onAnswer?.({ matches: matchesRef.current.map((m) => m ?? 0) })}
        className="mt-4 rounded-pill bg-primary px-3 py-3 text-white disabled:opacity-50"
      >
        {t("play.submit")}
      </button>
      {answered && <p className="mt-3 text-success">{t("play.answer_submitted")}</p>}
    </div>
  );
}

// A draggable answer card (left column). Drag listeners sit on the button, so
// a plain tap still selects it (accessible alternative).
function DraggableAnswer({
  id,
  text,
  selected,
  disabled,
  onTap,
}: {
  id: number;
  text: string;
  selected: boolean;
  disabled?: boolean;
  onTap: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `a${id}`,
    disabled,
  });
  return (
    <li
      ref={setNodeRef}
      className={`rounded border px-3 py-3 text-left ${
        selected ? "border-indigo-400 bg-gray-800" : ""
      } ${isDragging ? "opacity-40" : ""}`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        disabled={disabled}
        onClick={onTap}
        className="block w-full cursor-move touch-none text-left"
      >
        {text}
      </button>
    </li>
  );
}

// A droppable prompt (right column): highlights while a dragged answer hovers
// it (the visual drop destination), and accepts tap-to-place.
function DroppablePrompt({
  id,
  prompt,
  placedAnswer,
  placedIndex,
  disabled,
  armed,
  onTapPrompt,
  onTapPlaced,
}: {
  id: number;
  prompt: string;
  placedAnswer: string | null;
  placedIndex: number;
  disabled?: boolean;
  armed: boolean;
  onTapPrompt: () => void;
  onTapPlaced: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `p${id}` });
  const highlight = armed || isOver;
  return (
    <li
      ref={setNodeRef}
      className={`min-h-12 rounded border border-dashed px-3 py-2 text-left ${
        highlight ? "border-indigo-400 bg-gray-800/60" : ""
      }`}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={onTapPrompt}
        className="block w-full text-left"
      >
        <div className="font-semibold">{prompt}</div>
      </button>
      {placedAnswer !== null && (
        <DraggablePlacedAnswer
          id={placedIndex}
          text={placedAnswer}
          disabled={disabled}
          onTap={onTapPlaced}
        />
      )}
    </li>
  );
}

// A placed answer can be dragged again (to move it) or tapped to unplace it.
function DraggablePlacedAnswer({
  id,
  text,
  disabled,
  onTap,
}: {
  id: number;
  text: string;
  disabled?: boolean;
  onTap: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `a${id}`,
    disabled,
  });
  return (
    <button
      type="button"
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      disabled={disabled}
      onClick={onTap}
      className={`mt-1 block cursor-move touch-none rounded bg-gray-800 px-2 py-1 text-sm ${
        isDragging ? "opacity-40" : ""
      }`}
    >
      {text}
    </button>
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
            <li key={i} className="rounded-control border border-line-strong bg-surface px-2 py-1 text-ink text-sm">
              <span className="font-semibold">{p.prompt}</span>
              <span className="mx-1 text-ink-muted">→</span>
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
