"use client";

import { useRef, useState } from "react";

import {
  CORRECT_ORDER_MAX_STATEMENTS,
  CORRECT_ORDER_MIN_STATEMENTS,
  moveItem,
  t,
  tPlural,
  type CorrectOrderAggregate,
  type CorrectOrderSlideData,
} from "@slide-solution/shared";

import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";

import { shuffleIndexes } from "./shared";

import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function CorrectOrderEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const data = slide.data as CorrectOrderSlideData;
  const [question, setQuestion] = useState(data.question);
  const [statements, setStatements] = useState<string[]>([...data.statements]);
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= statements.length) return;
    const next = [...statements];
    [next[i], next[j]] = [next[j] as string, next[i] as string];
    setStatements(next);
  };
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon
        editor={editor}
        showTitle={false}
        onSave={() => editor.save({ type: "correctorder", question, statements })}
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
          {t("editor.statements")}
          {statements.map((statement, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="w-5 text-right text-gray-400">{i + 1}.</span>
              <input
                value={statement}
                onChange={(e) => {
                  const next = [...statements];
                  next[i] = e.target.value;
                  setStatements(next);
                }}
                className="flex-1 rounded border px-2 py-1"
              />
              <button
                type="button"
                disabled={i === 0}
                onClick={() => move(i, -1)}
                className="rounded border px-1 disabled:opacity-30"
              >
                {t("editor.up")}
              </button>
              <button
                type="button"
                disabled={i === statements.length - 1}
                onClick={() => move(i, 1)}
                className="rounded border px-1 disabled:opacity-30"
              >
                {t("editor.down")}
              </button>
              <button
                type="button"
                disabled={statements.length <= CORRECT_ORDER_MIN_STATEMENTS}
                onClick={() => setStatements(statements.filter((_, j) => j !== i))}
                className="rounded border px-1 text-red-400 disabled:opacity-30"
              >
                x
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={statements.length >= CORRECT_ORDER_MAX_STATEMENTS}
            onClick={() => setStatements([...statements, ""])}
            className="self-start rounded border px-2 py-1 text-xs disabled:opacity-30"
          >
            {t("editor.add_statement")}
          </button>
        </div>
      </EditorCommon>
    </SlideEditorFrame>
  );
}

function correctOrderAggregate(results: SlideViewProps["results"]): CorrectOrderAggregate | null {
  return results?.aggregate?.type === "correctorder" ? results.aggregate : null;
}

function statementsOf(slide: SlideViewProps["slide"]): string[] {
  const data = slide.data as Partial<CorrectOrderSlideData>;
  return Array.isArray(data.statements) ? data.statements : [];
}

function CorrectOrderProjector({ slide, phase, results }: SlideViewProps) {
  const co = slide.data as CorrectOrderSlideData;
  const agg = correctOrderAggregate(results);
  const statements = statementsOf(slide);
  if (phase === "reveal" && agg) {
    return (
      <>
        <h1 className="text-3xl font-bold sm:text-5xl">{co.question}</h1>
        <p className="mt-6 text-2xl">
          {tPlural("play.correct_count", agg.correctCount)} / {agg.total}
        </p>
        <ol className="mt-4 flex w-full max-w-2xl flex-col gap-2">
          {statements.map((s, i) => (
            <li key={i} className="rounded border px-4 py-3 text-left text-xl">
              <span className="mr-2 font-bold">{i + 1}.</span>
              {s}
            </li>
          ))}
        </ol>
      </>
    );
  }
  return (
    <>
      <h1 className="text-3xl font-bold sm:text-5xl">{slide.title || co.question}</h1>
      <ol className="mt-8 flex w-full max-w-2xl flex-col gap-3">
        {statements.map((s, i) => (
          <li key={i} className="rounded border px-4 py-4 text-left text-lg sm:text-2xl">
            {s}
          </li>
        ))}
      </ol>
    </>
  );
}

function CorrectOrderPlayer({ slide, onAnswer, answered }: SlideViewProps) {
  const co = slide.data as CorrectOrderSlideData;
  // Statements arrive shuffled by the server mask; on top of that, each
  // participant gets a random display order (client-side, display-only).
  // `order` tracks masked display indexes in the player's current arrangement
  // and is submitted as the payload.
  const statements = statementsOf(slide);
  const [order, setOrder] = useState<number[]>(() => shuffleIndexes(statements.length));
  const dragPosition = useRef<number | null>(null);
  // Tap-to-move fallback (touch has no HTML5 drag): tap an item, then tap a
  // target position; up/down buttons cover keyboard + touch accessibility.
  const [selected, setSelected] = useState<number | null>(null);
  const [hoverPos, setHoverPos] = useState<number | null>(null);
  const dropAt = (target: number) => {
    const from = dragPosition.current;
    dragPosition.current = null;
    if (from === null) return;
    setOrder((prev) => moveItem(prev, from, target));
    setSelected(null);
  };
  const tapItem = (position: number) => {
    if (answered) return;
    if (selected === null) {
      setSelected(position);
      return;
    }
    if (selected === position) {
      setSelected(null);
      return;
    }
    setOrder((prev) => moveItem(prev, selected, position));
    setSelected(null);
  };
  const moveBy = (position: number, dir: -1 | 1) => {
    if (answered) return;
    setOrder((prev) => moveItem(prev, position, position + dir));
  };
  return (
    <div className="mt-6">
      <h1 className="text-xl font-bold">{slide.title || t("play.question_fallback")}</h1>
      <p className="mt-2 text-lg">{co.question}</p>
      <p className="mt-1 text-sm text-gray-400">{t("play.drag_hint")}</p>
      <ol className="mt-4 flex flex-col gap-2">
        {order.map((displayIndex, position) => (
          <li
            key={displayIndex}
            draggable={!answered}
            onDragStart={() => {
              dragPosition.current = position;
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setHoverPos(position);
            }}
            onDragLeave={() => setHoverPos((p) => (p === position ? null : p))}
            onDrop={() => {
              setHoverPos(null);
              dropAt(position);
            }}
            className={`rounded border px-4 py-3 text-left text-lg ${
              answered ? "opacity-50" : "cursor-move"
            } ${selected === position ? "border-indigo-400 bg-gray-800" : ""} ${
              hoverPos === position ? "border-indigo-400/60" : ""
            }`}
          >
            <button
              type="button"
              disabled={answered}
              onClick={() => tapItem(position)}
              className="mr-2 inline-block font-bold"
              aria-label={`${position + 1}`}
            >
              {position + 1}.
            </button>
            <button
              type="button"
              disabled={answered}
              onClick={() => tapItem(position)}
              className="inline-block"
            >
              {statements[displayIndex]}
            </button>
            <span className="float-right flex gap-1">
              <button
                type="button"
                aria-label={t("editor.up")}
                disabled={answered || position === 0}
                onClick={() => moveBy(position, -1)}
                className="rounded border border-gray-700 px-2 py-0.5 text-sm disabled:opacity-30"
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={t("editor.down")}
                disabled={answered || position === order.length - 1}
                onClick={() => moveBy(position, 1)}
                className="rounded border border-gray-700 px-2 py-0.5 text-sm disabled:opacity-30"
              >
                ↓
              </button>
            </span>
          </li>
        ))}
      </ol>
      <button
        type="button"
        disabled={answered}
        onClick={() => onAnswer?.({ order })}
        className="mt-4 rounded bg-gray-100 px-3 py-3 text-gray-900 disabled:opacity-50"
      >
        {t("play.submit")}
      </button>
      {answered && <p className="mt-3 text-green-400">{t("play.answer_submitted")}</p>}
    </div>
  );
}

function CorrectOrderHost({ slide }: SlideViewProps) {
  const co = slide.data as CorrectOrderSlideData;
  const statements = statementsOf(slide);
  return (
    <div className="mt-1">
      <p>{co.question}</p>
      <ol className="mt-2 flex flex-col gap-1">
        {statements.map((s, i) => (
          <li key={i} className="rounded border px-2 py-1 text-sm">
            {i + 1}. {s}
          </li>
        ))}
      </ol>
    </div>
  );
}

export const correctOrderSlide: SlideComponents = {
  editor: CorrectOrderEditor,
  projector: CorrectOrderProjector,
  player: CorrectOrderPlayer,
  host: CorrectOrderHost,
};
