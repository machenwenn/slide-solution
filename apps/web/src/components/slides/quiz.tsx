"use client";

import { useState } from "react";
import { t, tPlural, type QuizAggregate, type QuizSlideData } from "@slide-solution/shared";
import { EditorCommon, OptionsEditor, SlideEditorFrame, useSlideEditor } from "./editor";
import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function QuizEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const data = slide.data as QuizSlideData;
  const [question, setQuestion] = useState(data.question);
  const [options, setOptions] = useState<string[]>([...data.options]);
  const [correctIndex, setCorrectIndex] = useState(data.correctIndex);
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon
        editor={editor}
        onSave={() => editor.save({ type: "quiz", question, options, correctIndex })}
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
  const quiz = slide.data as QuizSlideData;
  const agg = results?.aggregate?.type === "quiz" ? results.aggregate : null;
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
                <div className="mt-1 h-4 rounded bg-gray-800">
                  <div
                    className={`h-4 rounded ${isCorrect ? "bg-green-500" : "bg-blue-500"}`}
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
          <div key={i} className="rounded border px-4 py-6 text-lg sm:px-6 sm:py-8 sm:text-2xl">
            {opt}
          </div>
        ))}
      </div>
    </>
  );
}

function QuizPlayer({ slide, phase, results, onAnswer, answered }: SlideViewProps) {
  const quiz = slide.data as QuizSlideData;
  const agg = results?.aggregate?.type === "quiz" ? results.aggregate : null;
  if (phase === "reveal" && agg) {
    return (
      <div className="mt-6">
        <h1 className="text-xl font-bold">{quiz.question}</h1>
        <div className="mt-4 flex flex-col gap-2">
          {quiz.options.map((opt, i) => {
            const count = agg.counts[i] ?? 0;
            const isCorrect = agg.correctIndex === i;
            return (
              <div
                key={i}
                className={`rounded border p-3 ${isCorrect ? "border-green-500 bg-green-950" : ""}`}
              >
                <div className="flex justify-between">
                  <span>{opt}</span>
                  <span className="text-sm text-gray-400">{tPlural("play.votes", count)}</span>
                </div>
                <div className="mt-1 h-2 rounded bg-gray-800">
                  <div
                    className={`h-2 rounded ${isCorrect ? "bg-green-500" : "bg-gray-600"}`}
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
      <h1 className="text-xl font-bold">{slide.title || t("play.question_fallback")}</h1>
      <p className="mt-2 text-lg">{quiz.question}</p>
      <div className="mt-4 flex flex-col gap-2">
        {quiz.options.map((opt, i) => (
          <button
            key={i}
            type="button"
            disabled={answered}
            onClick={() => onAnswer?.({ optionIndex: i })}
            className="rounded border px-4 py-4 text-left text-lg disabled:opacity-50"
          >
            {opt}
          </button>
        ))}
      </div>
      {answered && <p className="mt-3 text-green-400">{t("play.answer_submitted")}</p>}
    </div>
  );
}

function QuizHost({ slide }: SlideViewProps) {
  const quiz = slide.data as QuizSlideData;
  return <p className="mt-1">{quiz.question}</p>;
}

export const quizSlide: SlideComponents = {
  editor: QuizEditor,
  projector: QuizProjector,
  player: QuizPlayer,
  host: QuizHost,
};
