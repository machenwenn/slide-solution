"use client";

import { useState } from "react";
import {
  t,
  tPlural,
  type OpenTextAnswerView,
  type OpenTextSlideData,
  slideHeadingTitle,
} from "@slide-solution/shared";
import { Button, Textarea } from "@slide-solution/ui";
import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";
import { AnswerWall } from "./shared";
import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function openTextAnswers(results: SlideViewProps["results"]): OpenTextAnswerView[] {
  const extras = results?.extras;
  const answers = extras?.answers;
  return Array.isArray(answers) ? (answers as OpenTextAnswerView[]) : [];
}

function OpenTextEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const data = editor.data as OpenTextSlideData;
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon editor={editor}>
        <label className="flex flex-col gap-2 text-sm font-medium text-ink">
          {t("editor.prompt")}
          <Textarea
            size="sm"
            value={data.prompt}
            onChange={(e) => editor.update({ prompt: e.target.value })}
            rows={2}
          />
        </label>
      </EditorCommon>
    </SlideEditorFrame>
  );
}

function OpenTextProjector({ slide, phase, results }: SlideViewProps) {
  const ot = slide.data as OpenTextSlideData;
  const wall = openTextAnswers(results);
  if (phase === "reveal") {
    return (
      wall.length > 0 && (
        <>
          <h1 className="text-4xl font-bold text-ink">{t("play.answers")}</h1>
          <AnswerWall answers={wall} />
        </>
      )
    );
  }
  return (
    <>
      {slide.title && <h1 className="text-3xl font-bold sm:text-5xl">{slide.title}</h1>}
      <p className="mt-6 text-xl sm:text-2xl">{ot.prompt}</p>
      {wall.length > 0 && <AnswerWall answers={wall} />}
    </>
  );
}

function OpenTextPlayer({ slide, phase, results, onAnswer }: SlideViewProps) {
  const ot = slide.data as OpenTextSlideData;
  const wall = openTextAnswers(results);
  const [text, setText] = useState("");
  return (
    <div className="mt-6">
      <h1 className="text-xl font-bold text-ink">{slideHeadingTitle(slide.data, t("play.question_fallback"))}</h1>
      <div className="mt-4">
        <p className="text-lg text-ink">{ot.prompt}</p>
        {phase === "show" && (
          <form
            className="mt-2 flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const v = text.trim();
              if (v) {
                onAnswer?.({ text: v });
                setText("");
              }
            }}
          >
            <Textarea
              size="md"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={280}
              rows={3}
            />
            <Button type="submit" className="self-start">
              {t("play.submit")}
            </Button>
          </form>
        )}
        {wall.length > 0 && <AnswerWall answers={wall} compact />}
      </div>
    </div>
  );
}

function OpenTextHost({ results, onAction, busy }: SlideViewProps) {
  const wall = openTextAnswers(results);
  if (wall.length === 0) return null;
  return (
    <div className="mt-3">
      <p className="text-sm font-semibold">{tPlural("host.answers_header", wall.length)}</p>
      <ul className="mt-2 flex flex-col gap-2">
        {wall.map((a) => (
          <li
            key={a.id}
            className="flex items-center justify-between gap-2 rounded-control border border-line bg-surface px-2 py-1 text-ink text-sm"
          >
            <span>
              {a.text} <span className="text-ink-muted">— {a.displayName}</span>
              {a.highlighted && (
                <span className="ml-1 text-warning">{t("host.highlighted")}</span>
              )}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onAction?.("highlight", { answerId: a.id })}
            >
              {t("host.highlight")}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export const openTextSlide: SlideComponents = {
  editor: OpenTextEditor,
  projector: OpenTextProjector,
  player: OpenTextPlayer,
  host: OpenTextHost,
};
