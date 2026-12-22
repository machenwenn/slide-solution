"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import {
  t,
  activeWheelParticipants,
  buildWheelSegments,
  SPIN_DURATION_MS,
  SPINNER_COLORS_KEY,
  SPINNER_EXCLUDED_KEY,
  type SpinResultPayload,
} from "@slide-solution/shared";

import { SpinnerWheel } from "@slide-solution/ui";

import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";

import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function SpinnerEditor({ deckId, slide }: SlideEditorProps) {
  // The spinner has no timer setting.
  const editor = useSlideEditor(deckId, slide, { noTimer: true });
  const { notify } = editor;
  useEffect(() => {
    notify({ type: "spinner" });
  }, [notify]);
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon editor={editor} showTimer={false} />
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

/** Server-assigned colors for this slide (slideState.wheelColors), if present. */
function colorMapOf(state: SlideViewProps["state"]): Record<string, string> | undefined {
  const v = state.slideState[SPINNER_COLORS_KEY];
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === "string") out[k] = val;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function excludedIdsOf(state: SlideViewProps["state"]): string[] {
  const v = state.slideState[SPINNER_EXCLUDED_KEY];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function useWheel(slide: SlideViewProps["slide"], slideEvent: SlideViewProps["slideEvent"], state: SlideViewProps["state"]) {
  const colorMap = colorMapOf(state);
  const excludedIds = useMemo(() => excludedIdsOf(state), [state]);
  const segments = useMemo(
    () =>
      buildWheelSegments(activeWheelParticipants(state.participants, excludedIds), colorMap),
    [state.participants, excludedIds, colorMap],
  );
  const spinResult = spinResultOf(slide, slideEvent);
  const target =
    spinResult != null ? segments.findIndex((seg) => seg.id === spinResult.winnerId) : null;
  return { segments, spinResult, target, excludedIds };
}

/**
 * The winner name is revealed only when the spin has finished — never at the
 * moment the spin button is pressed. `reveal()` is called by the wheel when its
 * animation stops (projector/host) or by a timer matching SPIN_DURATION_MS
 * (player view, which has no wheel). A reconnect snapshot of an already
 * finished spin reveals immediately.
 */
function useSpinReveal(spinResult: SpinResultPayload | null) {
  const [revealed, setRevealed] = useState(false);
  const spunAt = spinResult?.spunAt ?? null;
  const reveal = useCallback(() => setRevealed(true), []);
  // New draw: hide the name again.
  useEffect(() => {
    setRevealed(false);
  }, [spunAt]);
  // Already-finished spin (reconnect / late join): reveal right away.
  useEffect(() => {
    if (spinResult && Date.now() - spinResult.spunAt >= SPIN_DURATION_MS) setRevealed(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spunAt]);
  return { revealed, reveal };
}

function SpinnerProjector({ slide, state, slideEvent }: SlideViewProps) {
  const { segments, spinResult, target } = useWheel(slide, slideEvent, state);
  const { revealed, reveal } = useSpinReveal(spinResult);
  return (
    <>
      {slide.title && <h1 className="text-3xl font-bold sm:text-5xl">{slide.title}</h1>}
      <div className="mt-8 flex flex-col items-center">
        <SpinnerWheel
          segments={segments}
          targetIndex={target === -1 ? null : target}
          spinKey={spinResult ? spinResult.spunAt : null}
          size={340}
          onSpinEnd={reveal}
        />
        {spinResult && revealed && (
          <p className="mt-6 text-3xl font-bold text-green-400">
            {t("s.winner", { name: spinResult.winnerName })}
          </p>
        )}
      </div>
    </>
  );
}

function SpinnerPlayer({ slide, slideEvent }: SlideViewProps) {
  const spinResult = spinResultOf(slide, slideEvent);
  const { revealed, reveal } = useSpinReveal(spinResult);
  const spunAt = spinResult?.spunAt ?? null;
  // No wheel on the player screen: reveal when the spin duration has elapsed.
  useEffect(() => {
    if (!spinResult) return;
    const delay = Math.max(0, spinResult.spunAt + SPIN_DURATION_MS - Date.now());
    const id = window.setTimeout(reveal, delay);
    return () => window.clearTimeout(id);
  }, [spunAt, spinResult, reveal]);
  return (
    <div className="mt-6">
      {slide.title && <h1 className="text-xl font-bold text-ink">{slide.title}</h1>}
      <div className="mt-4 text-center">
        <p className="text-lg text-ink">{t("play.watch_wheel")}</p>
        {spinResult && revealed && (
          <p className="mt-4 text-2xl font-bold text-success">
            {t("play.winner", { name: spinResult.winnerName })}
          </p>
        )}
      </div>
    </div>
  );
}

function SpinnerHost({ slide, state, slideEvent, onAction, busy }: SlideViewProps) {
  const { segments, spinResult, target, excludedIds } = useWheel(slide, slideEvent, state);
  const { revealed, reveal } = useSpinReveal(spinResult);
  const winnerExcluded = spinResult != null && excludedIds.includes(spinResult.winnerId);
  const excludedNames = state.participants
    .filter((p) => excludedIds.includes(p.id))
    .map((p) => p.displayName);
  return (
    <div className="mt-3">
      <div className="mb-3">
        <SpinnerWheel
          segments={segments}
          targetIndex={target === -1 ? null : target}
          spinKey={spinResult ? spinResult.spunAt : null}
          size={200}
          onSpinEnd={reveal}
        />
      </div>
      <button
        type="button"
        onClick={() => onAction?.("spin")}
        disabled={busy}
        className="rounded bg-purple-600 px-4 py-2 text-white disabled:opacity-50"
      >
        {t("host.spin")}
      </button>
      {spinResult && revealed && (
        <div className="mt-2">
          <p className="text-lg font-semibold text-success">
            {t("host.winner", { name: spinResult.winnerName })}
          </p>
          <button
            type="button"
            disabled={winnerExcluded || busy}
            onClick={() => onAction?.("spin_remove", { participantId: spinResult.winnerId })}
            className="mt-1 rounded border px-3 py-1 text-sm disabled:opacity-50"
          >
            {t("host.remove_from_wheel", { name: spinResult.winnerName })}
          </button>
        </div>
      )}
      {excludedNames.length > 0 && (
        <p className="mt-3 text-sm text-ink-muted">
          {excludedNames.map((name) => (
            <span key={name} className="mr-2 line-through">
              {name}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

export const spinnerSlide: SlideComponents = {
  editor: SpinnerEditor,
  projector: SpinnerProjector,
  player: SpinnerPlayer,
  host: SpinnerHost,
};
