"use client";

import { slideHeadingTitle, t, tPlural, type PollAggregate, type PollSlideData } from "@slide-solution/shared";
import { Textarea } from "@slide-solution/ui";
import { EditorCommon, OptionsEditor, SlideEditorFrame, useSlideEditor } from "./editor";
import { RevealPending } from "./shared";

import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function PollEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const data = editor.data as PollSlideData;
  const question = data.question;
  const options = data.options;
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon editor={editor}>
        <label className="flex flex-col gap-2 text-sm font-medium text-ink">
          {t("editor.poll_question")}
          <Textarea
            size="sm"
            value={question}
            onChange={(e) => editor.update({ question: e.target.value })}
            rows={2}
          />
        </label>
        <OptionsEditor
          options={options}
          setOptions={(v) => editor.update({ options: v })}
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
            <div className="mt-1 h-4 rounded-sm bg-surface-muted">
              <div
                className="h-4 rounded-sm bg-primary"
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
          <div key={i} className="rounded-control border border-line bg-surface px-4 py-6 text-lg sm:px-6 sm:py-8 sm:text-2xl">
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
                <div className="mt-1 h-2 rounded-sm bg-surface-muted">
                  <div
                    className="h-2 rounded-sm bg-primary"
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
            className="rounded-control border border-line bg-surface px-4 py-4 text-left text-lg text-ink"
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
