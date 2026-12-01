"use client";

import { useMemo } from "react";
import {
  t,
  buildWheelSegments,
  SPINNER_EXCLUDED_KEY,
  type SpinResultPayload,
} from "@slide-solution/shared";
import { SpinnerWheel } from "@slide-solution/ui";
import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";
import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function SpinnerEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon editor={editor} onSave={() => editor.save({ type: "spinner" })} />
    </SlideEditorFrame>
  );
}

/** Latest spin_result slide:event for the current slide, if any. */
function spinResultOf(slide: SlideViewProps["slide"], slideEvent: SlideViewProps["slideEvent"]) {
  if (!slideEvent || slideEvent.slideId !== slide.id || slideEvent.name !== "spin_result") {
    return null;
  }
  return slideEvent.data as SpinResultPayload;
}

function useWheel(slide: SlideViewProps["slide"], slideEvent: SlideViewProps["slideEvent"], state: SlideViewProps["state"]) {
  const segments = useMemo(() => buildWheelSegments(state.participants), [state.participants]);
  const spinResult = spinResultOf(slide, slideEvent);
  const target =
    spinResult != null ? segments.findIndex((seg) => seg.id === spinResult.winnerId) : null;
  return { segments, spinResult, target };
}

function SpinnerProjector({ slide, state, slideEvent }: SlideViewProps) {
  const { segments, spinResult, target } = useWheel(slide, slideEvent, state);
  return (
    <>
      {slide.title && <h1 className="text-3xl font-bold sm:text-5xl">{slide.title}</h1>}
      <div className="mt-8 flex flex-col items-center">
        {segments.length > 0 && (
          <SpinnerWheel
            segments={segments}
            targetIndex={target === -1 ? null : target}
            spinKey={spinResult ? spinResult.spunAt : null}
            size={340}
          />
        )}
        {spinResult && (
          <p className="mt-6 text-3xl font-bold text-green-700">
            {t("s.winner", { name: spinResult.winnerName })}
          </p>
        )}
      </div>
    </>
  );
}

function SpinnerPlayer({ slide, slideEvent }: SlideViewProps) {
  const spinResult = spinResultOf(slide, slideEvent);
  return (
    <div className="mt-6">
      {slide.title && <h1 className="text-xl font-bold">{slide.title}</h1>}
      <div className="mt-4 text-center">
        <p className="text-lg">{t("play.watch_wheel")}</p>
        {spinResult && (
          <p className="mt-4 text-2xl font-bold text-green-700">
            {t("play.winner", { name: spinResult.winnerName })}
          </p>
        )}
      </div>
    </div>
  );
}

function SpinnerHost({ slide, state, slideEvent, onAction, busy }: SlideViewProps) {
  const { segments, spinResult, target } = useWheel(slide, slideEvent, state);
  const excludedRaw = state.slideState[SPINNER_EXCLUDED_KEY];
  const excludedIds = Array.isArray(excludedRaw)
    ? excludedRaw.filter((x): x is string => typeof x === "string")
    : [];
  return (
    <div className="mt-3">
      {segments.length > 0 && (
        <div className="mb-3">
          <SpinnerWheel
            segments={segments}
            targetIndex={target === -1 ? null : target}
            spinKey={spinResult ? spinResult.spunAt : null}
            size={200}
            spinDurationMs={4500}
          />
        </div>
      )}
      <button
        type="button"
        onClick={() => onAction?.("spin")}
        disabled={busy}
        className="rounded bg-purple-700 px-4 py-2 text-white disabled:opacity-50"
      >
        {t("host.spin")}
      </button>
      {spinResult && (
        <p className="mt-2 text-lg font-semibold text-green-700">
          {t("host.winner", { name: spinResult.winnerName })}
        </p>
      )}
      <ul className="mt-3 flex flex-col gap-1">
        {state.participants.map((p) => {
          const excluded = excludedIds.includes(p.id);
          return (
            <li key={p.id} className="flex items-center justify-between gap-2 text-sm">
              <span className={excluded ? "text-gray-400 line-through" : ""}>
                {p.displayName}
              </span>
              <button
                type="button"
                disabled={excluded || busy}
                onClick={() => onAction?.("spin_remove", { participantId: p.id })}
                className="rounded border px-2 py-0.5 text-xs disabled:opacity-50"
              >
                {t("host.exclude")}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export const spinnerSlide: SlideComponents = {
  editor: SpinnerEditor,
  projector: SpinnerProjector,
  player: SpinnerPlayer,
  host: SpinnerHost,
};
