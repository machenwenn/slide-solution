"use client";

import { useEffect, useState } from "react";

import {
  t,
  tPlural,
  type TrueFalseAggregate,
  type TrueFalseSlideData,
  slideHeadingTitle,
} from "@slide-solution/shared";

import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";

import { optionColor } from "./option-colors";
import { RevealPending } from "./shared";

import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function TrueFalseEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const { notify } = editor;
  const data = slide.data as TrueFalseSlideData;
  const [question, setQuestion] = useState(data.question);
  const [correctAnswer, setCorrectAnswer] = useState(data.correctAnswer);
  useEffect(() => {
    notify({ type: "truefalse", question, correctAnswer }, question.trim() !== "");
  }, [notify, question, correctAnswer]);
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
          {t("editor.correct_answer")}
          <div className="flex gap-4">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="correctAnswer"
                checked={correctAnswer}
                onChange={() => setCorrectAnswer(true)}
              />
              {t("editor.answer_true")}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="correctAnswer"
                checked={!correctAnswer}
                onChange={() => setCorrectAnswer(false)}
              />
              {t("editor.answer_false")}
            </label>
          </div>
        </div>
      </EditorCommon>
    </SlideEditorFrame>
  );
}

function trueFalseAggregate(results: SlideViewProps["results"]): TrueFalseAggregate | null {
  return results?.aggregate?.type === "truefalse" ? results.aggregate : null;
}

function TrueFalseProjector({ slide, phase, results }: SlideViewProps) {
  const tf = slide.data as TrueFalseSlideData;
  const agg = trueFalseAggregate(results);
  if (phase === "reveal" && agg) {
    const rows = [
      { label: t("play.true"), count: agg.trueCount, correct: agg.correctAnswer, color: optionColor(2) },
      { label: t("play.false"), count: agg.falseCount, correct: !agg.correctAnswer, color: optionColor(3) },
    ];
    return (
      <>
        <h1 className="text-3xl font-bold sm:text-5xl">{tf.question}</h1>
        <div className="mt-8 flex w-full max-w-2xl flex-col gap-3">
          {rows.map((row) => (
            <div key={row.label} className="text-left">
              <div className="flex justify-between text-xl">
                <span>
                  {row.label} {row.correct && "✓"}
                </span>
                <span>{row.count}</span>
              </div>
              <div className="mt-1 h-4 rounded bg-surface-muted">
                <div
                  className={`h-4 rounded ${row.color.bar}`}
                  style={{ width: `${agg.total > 0 ? (row.count / agg.total) * 100 : 0}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </>
    );
  }
  return (
    <>
      <h1 className="text-3xl font-bold sm:text-5xl">{slideHeadingTitle(slide.data, tf.question)}</h1>
      <div className="mt-8 grid w-full max-w-2xl grid-cols-2 gap-4">
        <div className={`rounded border px-4 py-6 text-center text-lg sm:px-6 sm:py-8 sm:text-2xl ${optionColor(2).box}`}>
          {t("play.true")}
        </div>
        <div className={`rounded border px-4 py-6 text-center text-lg sm:px-6 sm:py-8 sm:text-2xl ${optionColor(3).box}`}>
          {t("play.false")}
        </div>
      </div>
    </>
  );
}

function TrueFalsePlayer({ slide, phase, results, onAnswer, answered }: SlideViewProps) {
  const tf = slide.data as TrueFalseSlideData;
  const agg = trueFalseAggregate(results);
  if (phase === "reveal") {
    if (!agg) return <RevealPending />;
    return (
      <div className="mt-6">
        <h1 className="text-xl font-bold text-ink">{tf.question}</h1>
        <div className="mt-4 flex flex-col gap-2">
          {[
            { label: t("play.true"), count: agg.trueCount, correct: agg.correctAnswer, color: optionColor(2) },
            { label: t("play.false"), count: agg.falseCount, correct: !agg.correctAnswer, color: optionColor(3) },
          ].map((row) => (
            <div key={row.label} className={`rounded-control border border-line bg-surface p-3 text-ink ${row.color.box}`}>
              <div className="flex justify-between">
                <span>
                  {row.label} {row.correct && "✓"}
                </span>
                <span className="text-sm opacity-70">{tPlural("play.votes", row.count)}</span>
              </div>
              <div className="mt-1 h-2 rounded bg-surface-muted">
                <div
                  className={`h-2 rounded ${row.color.bar}`}
                  style={{ width: `${agg.total > 0 ? (row.count / agg.total) * 100 : 0}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="mt-6">
      <h1 className="text-xl font-bold text-ink">{slideHeadingTitle(slide.data, t("play.question_fallback"))}</h1>
      <p className="mt-2 text-lg text-ink">{tf.question}</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={answered}
          onClick={() => onAnswer?.({ answer: true })}
          className={`rounded border px-4 py-6 text-xl ${optionColor(2).box}`}
        >
          {t("play.true")}
        </button>
        <button
          type="button"
          disabled={answered}
          onClick={() => onAnswer?.({ answer: false })}
          className={`rounded border px-4 py-6 text-xl ${optionColor(3).box}`}
        >
          {t("play.false")}
        </button>
      </div>
      {answered && <p className="mt-3 text-success">{t("play.answer_submitted")}</p>}
    </div>
  );
}

function TrueFalseHost({ slide }: SlideViewProps) {
  const tf = slide.data as TrueFalseSlideData;
  return (
    <div className="mt-1">
      <p>{tf.question}</p>
      {"correctAnswer" in tf && (
        <p className="mt-1 text-sm text-ink-muted">
          {t("editor.correct_answer")}:{" "}
          {tf.correctAnswer ? t("editor.answer_true") : t("editor.answer_false")}
        </p>
      )}
    </div>
  );
}

export const trueFalseSlide: SlideComponents = {
  editor: TrueFalseEditor,
  projector: TrueFalseProjector,
  player: TrueFalsePlayer,
  host: TrueFalseHost,
};
