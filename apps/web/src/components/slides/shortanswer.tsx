"use client";

import { useEffect, useState } from "react";

import {
  SHORT_ANSWER_MAX_ANSWERS,
  t,
  tPlural,
  type ShortAnswerAggregate,
  type ShortAnswerSlideData,
  slideHeadingTitle,
} from "@slide-solution/shared";

import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";

import { RevealPending } from "./shared";

import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function ShortAnswerEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const { notify } = editor;
  const data = slide.data as ShortAnswerSlideData;
  const [question, setQuestion] = useState(data.question);
  const [acceptedAnswers, setAcceptedAnswers] = useState<string[]>([...data.acceptedAnswers]);
  useEffect(() => {
    notify(
      { type: "shortanswer", question, acceptedAnswers },
      question.trim() !== "" && acceptedAnswers.every((a) => a.trim() !== ""),
    );
  }, [notify, question, acceptedAnswers]);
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
          {t("editor.accepted_answers")}
          {acceptedAnswers.map((answer, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                value={answer}
                onChange={(e) => {
                  const next = [...acceptedAnswers];
                  next[i] = e.target.value;
                  setAcceptedAnswers(next);
                }}
                className="flex-1 rounded-control border border-line-strong bg-surface px-2 py-1 text-ink"
              />
              <button
                type="button"
                disabled={acceptedAnswers.length <= 1}
                onClick={() => setAcceptedAnswers(acceptedAnswers.filter((_, j) => j !== i))}
                className="rounded-control border border-line-strong px-1 text-danger disabled:opacity-30"
              >
                x
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={acceptedAnswers.length >= SHORT_ANSWER_MAX_ANSWERS}
            onClick={() => setAcceptedAnswers([...acceptedAnswers, ""])}
            className="self-start rounded-control border border-line-strong bg-surface px-2 py-1 text-ink text-xs disabled:opacity-30"
          >
            {t("editor.add_answer")}
          </button>
        </div>
      </EditorCommon>
    </SlideEditorFrame>
  );
}

function shortAnswerAggregate(results: SlideViewProps["results"]): ShortAnswerAggregate | null {
  return results?.aggregate?.type === "shortanswer" ? results.aggregate : null;
}

function acceptedAnswersOf(slide: SlideViewProps["slide"]): string[] {
  const data = slide.data as Partial<ShortAnswerSlideData>;
  return Array.isArray(data.acceptedAnswers) ? data.acceptedAnswers : [];
}

function ShortAnswerProjector({ slide, phase, results }: SlideViewProps) {
  const sa = slide.data as ShortAnswerSlideData;
  const agg = shortAnswerAggregate(results);
  if (phase === "reveal" && agg) {
    return (
      <>
        <h1 className="text-3xl font-bold sm:text-5xl">{sa.question}</h1>
        <p className="mt-6 text-2xl">
          {tPlural("play.correct_count", agg.correctCount)} / {agg.total}
        </p>
        {acceptedAnswersOf(slide).length > 0 && (
          <ul className="mt-4 flex w-full max-w-2xl flex-col gap-2">
            {acceptedAnswersOf(slide).map((a, i) => (
              <li key={i} className="rounded border px-4 py-2 text-left text-xl">
                {a}
              </li>
            ))}
          </ul>
        )}
      </>
    );
  }
  return (
    <>
      <h1 className="text-3xl font-bold sm:text-5xl">{slideHeadingTitle(slide.data, sa.question)}</h1>
      <p className="mt-6 text-xl sm:text-2xl">{sa.question}</p>
    </>
  );
}

function ShortAnswerPlayer(props: SlideViewProps) {
  // Interactive form only in "show"; in reveal the player sees the
  // correction (accepted answers are served by the server mask only at reveal).
  if (props.phase === "reveal") return <ShortAnswerReveal {...props} />;
  return <ShortAnswerForm {...props} />;
}

function ShortAnswerReveal({ slide, results, answered }: SlideViewProps) {
  const sa = slide.data as ShortAnswerSlideData;
  const agg = results?.aggregate?.type === "shortanswer" ? results.aggregate : null;
  const accepted = acceptedAnswersOf(slide);
  return (
    <div className="mt-6">
      <h1 className="text-xl font-bold text-ink">{slideHeadingTitle(slide.data, t("play.question_fallback"))}</h1>
      <p className="mt-2 text-lg text-ink">{sa.question}</p>
      {agg ? (
        <>
          <p className="mt-2 text-lg text-ink">
            {tPlural("play.correct_count", agg.correctCount)} / {agg.total}
          </p>
          {accepted.length > 0 && (
            <ul className="mt-4 flex flex-col gap-1">
              {accepted.map((a, i) => (
                <li
                  key={i}
                  className="rounded-control border border-line bg-surface px-3 py-2 text-left text-ink"
                >
                  {a}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <RevealPending />
      )}
      {answered && <p className="mt-3 text-success">{t("play.answer_submitted")}</p>}
    </div>
  );
}

function ShortAnswerForm({ slide, onAnswer, answered }: SlideViewProps) {
  const sa = slide.data as ShortAnswerSlideData;
  const [text, setText] = useState("");
  return (
    <div className="mt-6">
      <h1 className="text-xl font-bold text-ink">{slideHeadingTitle(slide.data, t("play.question_fallback"))}</h1>
      <p className="mt-2 text-lg text-ink">{sa.question}</p>
      <form
        className="mt-4 flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const v = text.trim();
          if (v && !answered) {
            onAnswer?.({ text: v });
          }
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={100}
          placeholder={t("play.answer_placeholder")}
          disabled={answered}
          className="rounded-control border border-line-strong bg-surface px-3 py-3 text-ink disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={answered || !text.trim()}
          className="self-start rounded-pill bg-primary px-3 py-3 text-white disabled:opacity-50"
        >
          {t("play.submit")}
        </button>
      </form>
      {answered && <p className="mt-3 text-success">{t("play.answer_submitted")}</p>}
    </div>
  );
}

function ShortAnswerHost({ slide }: SlideViewProps) {
  const sa = slide.data as ShortAnswerSlideData;
  return (
    <div className="mt-1">
      <p>{sa.question}</p>
      {acceptedAnswersOf(slide).length > 0 && (
        <ul className="mt-2 flex flex-col gap-1">
          {acceptedAnswersOf(slide).map((a, i) => (
            <li key={i} className="rounded-control border border-line-strong bg-surface px-2 py-1 text-ink text-sm">
              {a}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export const shortAnswerSlide: SlideComponents = {
  editor: ShortAnswerEditor,
  projector: ShortAnswerProjector,
  player: ShortAnswerPlayer,
  host: ShortAnswerHost,
};
