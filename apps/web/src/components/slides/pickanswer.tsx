"use client";

import { useEffect, useState } from "react";
import {
  correctIndexesOf,
  slideHeadingTitle,
  t,
  tPlural,
  type PickAnswerSlideData,
} from "@slide-solution/shared";
import { EditorCommon, OptionsEditor, SlideEditorFrame, useSlideEditor } from "./editor";
import { optionColor } from "./option-colors";
import { RevealPending } from "./shared";
import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function QuizEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const { notify } = editor;
  const data = slide.data as PickAnswerSlideData;
  const [question, setQuestion] = useState(data.question);
  const [options, setOptions] = useState<string[]>([...data.options]);
  // Multi-correct (lot 12): checkboxes mark every correct option; at least one
  // is required to save. The legacy correctIndex is written alongside (first
  // entry) so old readers keep working.
  const [correctIndexes, setCorrectIndexes] = useState<number[]>(correctIndexesOf(data));
  // Autosave: every change pushes the assembled payload to the draft
  // controller; at least one correct option is required for a valid send.
  useEffect(() => {
    notify(
      {
        type: "pickanswer",
        question,
        options,
        correctIndex: correctIndexes[0] ?? 0,
        correctIndexes,
      },
      correctIndexes.length > 0,
    );
  }, [notify, question, options, correctIndexes]);
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon
        showTitle={false}
        editor={editor}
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
          correctIndexes={correctIndexes}
          setCorrectIndexes={setCorrectIndexes}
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
            // Reveal marks EVERY correct option (multi-correct), legacy
            // aggregates only carry correctIndex.
            const isCorrect = (agg.correctIndexes ?? [agg.correctIndex]).includes(i);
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
      <h1 className="text-3xl font-bold sm:text-5xl">{slideHeadingTitle(slide.data, quiz.question)}</h1>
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
  // Multi-correct (lot 12): the masked slide carries the non-revealing
  // `multiCorrect` flag, so the player can offer multi-select + Submit without
  // knowing which options are correct. Single-correct keeps one-tap submit.
  // Hooks first: the reveal branch below returns early.
  const multi = quiz.multiCorrect === true;
  const [selected, setSelected] = useState<number[]>([]);
  if (phase === "reveal") {
    if (!agg) return <RevealPending />;
    return (
      <div className="mt-6">
        <h1 className="text-xl font-bold text-ink">{quiz.question}</h1>
        <div className="mt-4 flex flex-col gap-2">
          {quiz.options.map((opt, i) => {
            const count = agg.counts[i] ?? 0;
            const isCorrect = (agg.correctIndexes ?? [agg.correctIndex]).includes(i);
            return (
              <div key={i} className={`rounded-control border p-3 ${optionColor(i).box}`}>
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
      <h1 className="text-xl font-bold text-ink">{slideHeadingTitle(slide.data, t("play.question_fallback"))}</h1>
      <p className="mt-2 text-lg text-ink">{quiz.question}</p>
      {multi && !answered && (
        <p className="mt-2 text-sm text-ink-muted">{t("play.multi_hint")}</p>
      )}
      <div className="mt-4 flex flex-col gap-2">
        {quiz.options.map((opt, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={multi ? selected.includes(i) : undefined}
            disabled={answered}
            onClick={() => {
              if (multi) {
                setSelected((s) => (s.includes(i) ? s.filter((x) => x !== i) : [...s, i]));
              } else {
                onAnswer?.({ optionIndex: i });
              }
            }}
            className={`rounded border px-4 py-4 text-left text-lg ${optionColor(i).box}`}
          >
            {opt}
          </button>
        ))}
      </div>
      {multi && !answered && (
        <button
          type="button"
          disabled={selected.length === 0}
          onClick={() => onAnswer?.({ optionIndexes: selected, optionIndex: selected[0] })}
          className="mt-3 rounded-pill bg-primary px-6 py-3 text-base font-semibold text-white transition-colors duration-fast hover:bg-primary-hover disabled:opacity-50"
        >
          {t("play.submit")}
        </button>
      )}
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
            className={`rounded-control border px-2 py-1 text-sm ${optionColor(i).box}`}
          >
            {opt}
            {correctIndexesOf(quiz).includes(i) && " ✓"}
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
