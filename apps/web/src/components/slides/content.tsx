"use client";

import { useState } from "react";
import {
  t,
  type ContentSlideData,
} from "@slide-solution/shared";
import { Button } from "@slide-solution/ui";
import { GraphicContentView } from "@/components/content-graphic/GraphicContentView";
import { GraphicPresetPicker } from "@/components/content-graphic/GraphicPresetPicker";
import { GraphicPropertiesPanel } from "@/components/content-graphic/GraphicPropertiesPanel";
import { useGraphicCommit } from "@/components/content-graphic/useGraphicCommit";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { EditorCommon, SlideEditorFrame } from "./editor";
import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function ContentEditor({ deckId, slide }: SlideEditorProps) {
  const state = useGraphicCommit(deckId, slide);
  const editor = state.editor;
  const { store, history, graphicWritesEnabled } = useDeckDraft();
  const [converting, setConverting] = useState(false);
  const data = state.data;
  if (data.graphic !== undefined) {
    return (
      <SlideEditorFrame slide={slide}>
        <GraphicPropertiesPanel deckId={deckId} slide={slide} state={state} />
      </SlideEditorFrame>
    );
  }
  if (converting) {
    const draft = store.getSnapshot().slides[slide.id];
    return (
      <SlideEditorFrame slide={slide}>
        <GraphicPresetPicker
          mode="convert"
          legacyData={data}
          legacyImageId={draft?.imageId ?? slide.imageId}
          disabled={!graphicWritesEnabled}
          onBack={() => setConverting(false)}
          onSelect={(_preset, nextData, imageId) => {
            const current = store.getSnapshot().slides[slide.id];
            history.closeGroup();
            store.setSlideData(
              slide.id,
              nextData,
              null,
              current?.valid ?? true,
              "",
              imageId,
            );
            history.closeGroup();
            setConverting(false);
          }}
        />
      </SlideEditorFrame>
    );
  }
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon editor={editor}>
        <label className="flex flex-col gap-1 text-sm">
          {t("editor.body")}
          <textarea
            value={data.body}
            onChange={(e) => editor.update({ body: e.target.value })}
            className="rounded-control border border-line-strong bg-surface px-2 py-1 text-ink"
            rows={6}
          />
        </label>
      </EditorCommon>
      <Button
        type="button"
        variant="outline"
        data-convert-graphic
        onClick={() => setConverting(true)}
      >
        {t("editor.graphic_convert")}
      </Button>
    </SlideEditorFrame>
  );
}

/** Static title/body presentation shared by the projector and the read-only
 *  editor thumbnail: both compose the exact same nodes at the 1280×720
 *  reference, so a miniature matches the main stage. */
export function ContentStaticView({ title, body }: { title: string; body: string }) {
  return (
    <>
      {title && <h1 className="text-3xl font-bold sm:text-5xl">{title}</h1>}
      <p className="mt-6 whitespace-pre-wrap text-2xl">{body}</p>
    </>
  );
}

function ContentProjector({ slide, state }: SlideViewProps) {
  const data = slide.data as ContentSlideData;
  if (data.graphic !== undefined) {
    return (
      <GraphicContentView
        data={data}
        surface="projector"
        pin={state.pin}
        slideId={slide.id}
        className="h-full min-h-0 w-full flex-1"
      />
    );
  }
  return <ContentStaticView title={slide.title} body={data.body} />;
}

function ContentPlayer({ slide, state }: SlideViewProps) {
  const data = slide.data as ContentSlideData;
  if (data.graphic !== undefined) {
    return (
      <GraphicContentView
        data={data}
        surface="player"
        pin={state.pin}
        slideId={slide.id}
        className="mt-6 aspect-video max-h-[70dvh] w-full"
      />
    );
  }
  return (
    <div className="mt-6">
      {slide.title && <h1 className="text-xl font-bold text-ink">{slide.title}</h1>}
      <p className="mt-2 whitespace-pre-wrap">{data.body}</p>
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
