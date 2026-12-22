"use client";

import { useEffect, useState } from "react";
import { t, type ContentSlideData } from "@slide-solution/shared";
import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";
import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function ContentEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const { notify } = editor;
  const data = slide.data as ContentSlideData;
  const [body, setBody] = useState(data.body);
  useEffect(() => {
    notify({ type: "content", body }, body.trim() !== "");
  }, [notify, body]);
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon editor={editor}>
        <label className="flex flex-col gap-1 text-sm">
          {t("editor.body")}
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            className="rounded-control border border-line-strong bg-surface px-2 py-1 text-ink"
            rows={6}
          />
        </label>
      </EditorCommon>
    </SlideEditorFrame>
  );
}

function ContentProjector({ slide }: SlideViewProps) {
  const body = (slide.data as ContentSlideData).body;
  return (
    <>
      {slide.title && <h1 className="text-3xl font-bold sm:text-5xl">{slide.title}</h1>}
      <p className="mt-6 whitespace-pre-wrap text-2xl">{body}</p>
    </>
  );
}

function ContentPlayer({ slide }: SlideViewProps) {
  const body = (slide.data as ContentSlideData).body;
  return (
    <div className="mt-6">
      {slide.title && <h1 className="text-xl font-bold text-ink">{slide.title}</h1>}
      <p className="mt-2 whitespace-pre-wrap">{body}</p>
    </div>
  );
}

function ContentHost() {
  return null;
}

export const contentSlide: SlideComponents = {
  editor: ContentEditor,
  projector: ContentProjector,
  player: ContentPlayer,
  host: ContentHost,
};
