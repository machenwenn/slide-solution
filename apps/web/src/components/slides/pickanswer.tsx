"use client";

import { useState } from "react";
import { t, tPlural, type PickAnswerSlideData } from "@slide-solution/shared";
import { EditorCommon, OptionsEditor, SlideEditorFrame, useSlideEditor } from "./editor";
import { optionColor } from "./option-colors";
import { RevealPending } from "./shared";
import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function QuizEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const data = slide.data as PickAnswerSlideData;
  const [question, setQuestion] = useState(data.question);
  const [options, setOptions] = useState<string[]>([...data.options]);
  const [correctIndex, setCorrectIndex] = useState(data.correctIndex);
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon
        showTitle={false}
        editor={editor}
        onSave={() => editor.save({ type: "pickanswer", question, options, correctIndex })}
      >
        <label className="flex flex-col gap-1 text-sm">
          {t("editor.question")}
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="rounded-control border border-line-strong bg-surface px-2 py-1 text-ink"
            rows={2}
          />
        </label>
        <OptionsEditor
          options={options}
          setOptions={setOptions}
          correctIndex={correctIndex}
          setCorrectIndex={setCorrectIndex}
          maxOptions={4}
          withCorrect
          labels={{ options: t("editor.options_quiz"), addOption: t("editor.add_option") }}
        />
      </EditorCommon>
    </SlideEditorFrame>
  );
}

function QuizProjector({ slide, phase, results }: SlideViewProps) {
  const quiz = slide.data as PickAnswerSlideData;
  const agg = results?.aggregate?.type === "pickanswer" ? results.aggregate : null;
  if (phase === "reveal" && agg) {
    return (
      <>
        <h1 className="text-3xl font-bold sm:text-5xl">{quiz.question}</h1>
        <div className="mt-8 flex w-full max-w-2xl flex-col gap-3">
          {quiz.options.map((opt, i) => {
            const count = agg.counts[i] ?? 0;
            const isCorrect = agg.correctIndex === i;
            return (
              <div key={i} className="text-left">
                <div className="flex justify-between text-xl">
                  <span>
                    {opt} {isCorrect && "✓"}
                  </span>
                  <span>{count}</span>
                </div>
                <div className="mt-1 h-4 rounded bg-surface-muted">
                  <div
                    className={`h-4 rounded ${optionColor(i).bar}`}
                    style={{ width: `${agg.total > 0 ? (count / agg.total) * 100 : 0}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </>
    );
  }
  return (
    <>
      <h1 className="text-3xl font-bold sm:text-5xl">{slide.title || quiz.question}</h1>
      <div className="mt-8 grid w-full max-w-2xl grid-cols-2 gap-4">
        {quiz.options.map((opt, i) => (
          <div
            key={i}
            className={`rounded border px-4 py-6 text-lg sm:px-6 sm:py-8 sm:text-2xl ${optionColor(i).box}`}
          >
            {opt}
          </div>
        ))}
      </div>
    </>
  );
}

function QuizPlayer({ slide, phase, results, onAnswer, answered }: SlideViewProps) {
  const quiz = slide.data as PickAnswerSlideData;
  const agg = results?.aggregate?.type === "pickanswer" ? results.aggregate : null;
  if (phase === "reveal") {
    if (!agg) return <RevealPending />;
    return (
      <div className="mt-6">
        <h1 className="text-xl font-bold text-ink">{quiz.question}</h1>
        <div className="mt-4 flex flex-col gap-2">
          {quiz.options.map((opt, i) => {
            const count = agg.counts[i] ?? 0;
            const isCorrect = agg.correctIndex === i;
            return (
              <div key={i} className={`rounded-control border border-line bg-surface p-3 text-ink ${optionColor(i).box}`}>
                <div className="flex justify-between">
                  <span>
                    {opt} {isCorrect && "✓"}
                  </span>
                  <span className="text-sm opacity-70">{tPlural("play.votes", count)}</span>
                </div>
                <div className="mt-1 h-2 rounded bg-surface-muted">
                  <div
                    className={`h-2 rounded ${optionColor(i).bar}`}
                    style={{ width: `${agg.total > 0 ? (count / agg.total) * 100 : 0}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }
  return (
    <div className="mt-6">
      <h1 className="text-xl font-bold text-ink">{slide.title || t("play.question_fallback")}</h1>
      <p className="mt-2 text-lg text-ink">{quiz.question}</p>
      <div className="mt-4 flex flex-col gap-2">
        {quiz.options.map((opt, i) => (
          <button
            key={i}
            type="button"
            disabled={answered}
            onClick={() => onAnswer?.({ optionIndex: i })}
            className={`rounded border px-4 py-4 text-left text-lg text-ink disabled:opacity-50 ${optionColor(i).box}`}
          >
            {opt}
          </button>
        ))}
      </div>
      {answered && <p className="mt-3 text-success">{t("play.answer_submitted")}</p>}
    </div>
  );
}

function QuizHost({ slide }: SlideViewProps) {
  const quiz = slide.data as PickAnswerSlideData;
  return (
    <div className="mt-1">
      <p>{quiz.question}</p>
      <ul className="mt-2 flex flex-col gap-1">
        {quiz.options.map((opt, i) => (
          <li
            key={i}
            className={`rounded-control border border-line-strong bg-surface px-2 py-1 text-ink text-sm ${optionColor(i).box}`}
          >
            {opt}
            {"correctIndex" in quiz && i === quiz.correctIndex && " ✓"}
          </li>
        ))}
      </ul>
    </div>
  );
}

export const pickAnswerSlide: SlideComponents = {
  editor: QuizEditor,
  projector: QuizProjector,
  player: QuizPlayer,
  host: QuizHost,
};
