"use client";

import { useEffect, useState } from "react";
import {
  t,
  type WordCloudSlideData,
  slideHeadingTitle,
} from "@slide-solution/shared";
import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";
import { WordCloud } from "./shared";
import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function WordCloudEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const { notify } = editor;
  const data = slide.data as WordCloudSlideData;
  const [prompt, setPrompt] = useState(data.prompt);
  useEffect(() => {
    notify({ type: "wordcloud", prompt }, prompt.trim() !== "");
  }, [notify, prompt]);
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon editor={editor}>
        <label className="flex flex-col gap-1 text-sm">
          {t("editor.prompt")}
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            className="rounded-control border border-line-strong bg-surface px-2 py-1 text-ink"
            rows={2}
          />
        </label>
      </EditorCommon>
    </SlideEditorFrame>
  );
}

function WordCloudProjector({ slide, phase, results }: SlideViewProps) {
  const wc = slide.data as WordCloudSlideData;
  const agg = results?.aggregate?.type === "wordcloud" ? results.aggregate : null;
  if (phase === "reveal") {
    return (
      <>
        <h1 className="text-4xl font-bold text-ink">{wc.prompt}</h1>
        {agg && <WordCloud entries={agg.entries} />}
      </>
    );
  }
  return (
    <>
      {slide.title && <h1 className="text-3xl font-bold sm:text-5xl">{slide.title}</h1>}
      <p className="mt-6 text-xl sm:text-2xl">{wc.prompt}</p>
      {agg && <WordCloud entries={agg.entries} />}
    </>
  );
}

function WordCloudPlayer({ slide, phase, results, onAnswer }: SlideViewProps) {
  const wc = slide.data as WordCloudSlideData;
  const agg = results?.aggregate?.type === "wordcloud" ? results.aggregate : null;
  const [word, setWord] = useState("");
  return (
    <div className="mt-6">
      <h1 className="text-xl font-bold text-ink">{slideHeadingTitle(slide.data, t("play.question_fallback"))}</h1>
      <div className="mt-4">
        <p className="text-lg text-ink">{wc.prompt}</p>
        {phase === "show" && (
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const w = word.trim();
              if (w) {
                onAnswer?.({ words: [w] });
                setWord("");
              }
            }}
          >
            <input
              value={word}
              onChange={(e) => setWord(e.target.value)}
              maxLength={30}
              placeholder={t("play.word_placeholder")}
              className="flex-1 rounded-control border border-line-strong bg-surface px-3 py-3 text-ink"
            />
            <button type="submit" className="rounded bg-gray-100 px-3 py-3 text-gray-900">
              {t("play.add")}
            </button>
          </form>
        )}
        {agg && agg.entries.length > 0 && <WordCloud entries={agg.entries} compact />}
      </div>
    </div>
  );
}

function WordCloudHost() {
  return null;
}

export const wordCloudSlide: SlideComponents = {
  editor: WordCloudEditor,
  projector: WordCloudProjector,
  player: WordCloudPlayer,
  host: WordCloudHost,
};
