"use client";

import { useState } from "react";

import {
  SHORT_ANSWER_MAX_ANSWERS,
  t,
  tPlural,
  type ShortAnswerAggregate,
  type ShortAnswerSlideData,
  slideHeadingTitle,
} from "@slide-solution/shared";
import { Button, IconButton, Input, Textarea } from "@slide-solution/ui";

import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";

import { RevealPending } from "./shared";

import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function ShortAnswerEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const data = editor.data as ShortAnswerSlideData;
  const question = data.question;
  const acceptedAnswers = data.acceptedAnswers;
  const setAcceptedAnswers = (v: string[]) => editor.update({ acceptedAnswers: v });
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon editor={editor} showTitle={false}>
        <label className="flex flex-col gap-2 text-sm font-medium text-ink">
          {t("editor.question")}
          <Textarea
            size="sm"
            value={question}
            onChange={(e) => editor.update({ question: e.target.value })}
            rows={2}
          />
        </label>
        <div className="flex flex-col gap-2 text-sm">
          {t("editor.accepted_answers")}
          {acceptedAnswers.map((answer, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                size="sm"
                value={answer}
                onChange={(e) => {
                  const next = [...acceptedAnswers];
                  next[i] = e.target.value;
                  setAcceptedAnswers(next);
                }}
                className="flex-1"
              />
              <IconButton
                type="button"
                size="sm"
                label={t("editor.delete")}
                disabled={acceptedAnswers.length <= 1}
                onClick={() => setAcceptedAnswers(acceptedAnswers.filter((_, j) => j !== i))}
                className="shrink-0 text-danger hover:bg-danger/10 hover:text-danger"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="h-4 w-4" aria-hidden="true">
                  <path d="M18 6L6 18" />
                  <path d="M6 6l12 12" />
                </svg>
              </IconButton>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            disabled={acceptedAnswers.length >= SHORT_ANSWER_MAX_ANSWERS}
            onClick={() => setAcceptedAnswers([...acceptedAnswers, ""])}
          >
            {t("editor.add_answer")}
          </Button>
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
              <li key={i} className="rounded-control border border-line bg-surface px-4 py-2 text-left text-xl">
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
        <Input
          size="md"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={100}
          placeholder={t("play.answer_placeholder")}
          disabled={answered}
        />
        <Button
          type="submit"
          className="self-start"
          disabled={answered || !text.trim()}
        >
          {t("play.submit")}
        </Button>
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
            <li key={i} className="rounded-control border border-line bg-surface px-2 py-1 text-ink text-sm">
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
