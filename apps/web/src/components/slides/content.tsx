"use client";

import type { ContentSlideData } from "@slide-solution/shared";
import { GraphicContentView } from "@/components/content-graphic/GraphicContentView";
import type { SlideReadingComponents, SlideViewProps } from "./types";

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

export const contentSlide: SlideReadingComponents = {
  projector: ContentProjector,
  player: ContentPlayer,
  host: ContentHost,
};
