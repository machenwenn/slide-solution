"use client";

import { useEffect, useState } from "react";
import { slideHeadingTitle, t, tPlural, type PollAggregate, type PollSlideData } from "@slide-solution/shared";
import { EditorCommon, OptionsEditor, SlideEditorFrame, useSlideEditor } from "./editor";
import { RevealPending } from "./shared";

import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function PollEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const { notify } = editor;
  const data = slide.data as PollSlideData;
  const [question, setQuestion] = useState(data.question);
  const [options, setOptions] = useState<string[]>([...data.options]);
  useEffect(() => {
    notify(
      { type: "poll", question, options },
      question.trim() !== "" && options.every((o) => o.trim() !== ""),
    );
  }, [notify, question, options]);
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon editor={editor}>
        <label className="flex flex-col gap-1 text-sm">
          {t("editor.poll_question")}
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
          maxOptions={8}
          withCorrect={false}
          labels={{ options: t("editor.options_poll"), addOption: t("editor.add_option") }}
        />
      </EditorCommon>
    </SlideEditorFrame>
  );
}

function PollBars({ poll, agg }: { poll: PollSlideData; agg: PollAggregate }) {
  return (
    <div className="mt-8 flex w-full max-w-2xl flex-col gap-3">
      {poll.options.map((opt, i) => {
        const count = agg.counts[i] ?? 0;
        return (
          <div key={i} className="text-left">
            <div className="flex justify-between text-xl">
              <span>{opt}</span>
              <span>{count}</span>
            </div>
            <div className="mt-1 h-4 rounded bg-gray-800">
              <div
                className="h-4 rounded bg-blue-500"
                style={{ width: `${agg.total > 0 ? (count / agg.total) * 100 : 0}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function PollProjector({ slide, phase, results }: SlideViewProps) {
  const poll = slide.data as PollSlideData;
  const agg = results?.aggregate?.type === "poll" ? results.aggregate : null;
  if (phase === "reveal" && agg) {
    return (
      <>
        <h1 className="text-4xl font-bold text-ink">{poll.question}</h1>
        <PollBars poll={poll} agg={agg} />
      </>
    );
  }
  return (
    <>
      {slide.title && <h1 className="text-3xl font-bold sm:text-5xl">{slide.title}</h1>}
      <p className="mt-6 text-xl sm:text-2xl">{poll.question}</p>
      <div className="mt-8 grid w-full max-w-2xl grid-cols-2 gap-4">
        {poll.options.map((opt, i) => (
          <div key={i} className="rounded border px-4 py-6 text-lg sm:px-6 sm:py-8 sm:text-2xl">
            {opt}
          </div>
        ))}
      </div>
    </>
  );
}

function PollPlayer({ slide, phase, results, onAnswer }: SlideViewProps) {
  const poll = slide.data as PollSlideData;
  const agg = results?.aggregate?.type === "poll" ? results.aggregate : null;
  if (phase === "reveal") {
    if (!agg) return <RevealPending />;
    return (
      <div className="mt-6">
        <h1 className="text-xl font-bold text-ink">{poll.question}</h1>
        <div className="mt-4 flex flex-col gap-2">
          {poll.options.map((opt, i) => {
            const count = agg.counts[i] ?? 0;
            return (
              <div key={i} className="rounded-control border border-line bg-surface p-3 text-ink">
                <div className="flex justify-between">
                  <span>{opt}</span>
                  <span className="text-sm text-ink-muted">{tPlural("play.votes", count)}</span>
                </div>
                <div className="mt-1 h-2 rounded bg-surface-muted">
                  <div
                    className="h-2 rounded bg-blue-500"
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
      <p className="mt-2 text-lg text-ink">{poll.question}</p>
      <div className="mt-4 flex flex-col gap-2">
        {poll.options.map((opt, i) => (
          <button
            key={i}
            type="button"
            onClick={() => onAnswer?.({ optionIndex: i })}
            className="rounded border px-4 py-4 text-left text-lg text-ink"
          >
            {opt}
          </button>
        ))}
      </div>
      <p className="mt-3 text-sm text-ink-muted">{t("play.change_vote")}</p>
    </div>
  );
}

function PollHost() {
  return null;
}

export const pollSlide: SlideComponents = {
  editor: PollEditor,
  projector: PollProjector,
  player: PollPlayer,
  host: PollHost,
};
