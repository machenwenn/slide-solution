"use client";

import { useState } from "react";
import {
  t,
  type WordCloudSlideData,
  slideHeadingTitle,
} from "@slide-solution/shared";
import { Button, Input, Textarea } from "@slide-solution/ui";
import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";
import { WordCloud } from "./shared";
import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function WordCloudEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const data = editor.data as WordCloudSlideData;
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
            <Input
              size="md"
              className="flex-1"
              value={word}
              onChange={(e) => setWord(e.target.value)}
              maxLength={30}
              placeholder={t("play.word_placeholder")}
            />
            <Button type="submit">{t("play.add")}</Button>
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
