"use client";

import { useCallback, type ReactNode } from "react";
import {
  hasSlideTimer,
  slideDataSchema,
  slideTimerSchema,
  SLIDE_TIMER_MAX_SECONDS,
  SLIDE_TIMER_MIN_SECONDS,
  t,
  type SlideData,
} from "@slide-solution/shared";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { timerTextOf } from "@/lib/deck-draft-store";
import { Button, IconButton, Input } from "@slide-solution/ui";
import type { EditorSlide } from "./types";

// Shared editor plumbing: title + timer fields bound to the draft controller.
// The DRAFT is the single source of business data for every form field: inputs
// render the draft values and user events write through to the store. Nothing
// emits on mount, so opening or navigating between slide types produces zero
// write mutations and zero version increments. Invalid intermediate states
// (e.g. an emptied duration) stay in the draft, keep their exact raw text and
// are never persisted until valid again.

function parseTimerText(text: string): { seconds: number | null; valid: boolean } {
  const trimmed = text.trim();
  if (trimmed === "") return { seconds: null, valid: false };
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return { seconds: null, valid: false };
  return { seconds: n, valid: slideTimerSchema.safeParse(n).success };
}

export function useSlideEditor(
  deckId: string,
  slide: EditorSlide,
  opts?: { noTimer?: boolean },
) {
  const { store, snapshot } = useDeckDraft();
  const slideId = slide.id;
  const draft = snapshot.slides[slideId];
  const data = draft?.data ?? slide.data;
  const noTimer = opts?.noTimer ?? !hasSlideTimer(data.type);
  const timerText = noTimer
    ? ""
    : (draft?.timerText ?? timerTextOf(data, draft?.timerSeconds ?? slide.timerSeconds));
  const timerValid = noTimer || parseTimerText(timerText).valid;

  /** Read-modify-write against the LATEST store state (sequential updates in
   *  one event handler must not overwrite each other), then validate exactly
   *  like the server schema and push to the draft. */
  const commit = useCallback(
    (
      mutate: (d: SlideData, text: string) => { data: SlideData; timerText: string },
      extraValid = true,
    ) => {
      const current = store.getSnapshot().slides[slideId];
      const baseData = current?.data ?? slide.data;
      const baseText = noTimer
        ? ""
        : (current?.timerText ??
          timerTextOf(baseData, current?.timerSeconds ?? slide.timerSeconds));
      const next = mutate(baseData, baseText);
      const text = noTimer ? "" : next.timerText;
      const parsed = parseTimerText(text);
      const timerSeconds = noTimer ? null : parsed.seconds;
      const schemaValid = slideDataSchema.safeParse(next.data).success;
      store.setSlideData(
        slideId,
        next.data,
        timerSeconds,
        extraValid && (noTimer || parsed.valid) && schemaValid,
        text,
      );
    },
    [store, slideId, slide, noTimer],
  );

  const setTitle = useCallback(
    (value: string) => {
      commit((d, text) => ({ data: { ...d, title: value }, timerText: text }));
    },
    [commit],
  );

  const setTimer = useCallback(
    (value: string) => {
      commit((d) => ({ data: d, timerText: value }));
    },
    [commit],
  );

  /** Called by the concrete type editor from its own field events. */
  const update = useCallback(
    (patch: Record<string, unknown>, extraValid = true) => {
      commit((d, text) => ({ data: { ...d, ...patch }, timerText: text }), extraValid);
    },
    [commit],
  );

  return { data, title: data.title, setTitle, timer: timerText, setTimer, timerValid, update };
}

export type SlideEditor = ReturnType<typeof useSlideEditor>;

export function SlideEditorFrame({
  children,
}: {
  // Accepted for call-site compatibility; the fixed panel header (icon +
  // localized type name) is rendered by the editor page, not here.
  slide: EditorSlide;
  children: ReactNode;
}) {
  // The fixed panel header (icon + localized type name) lives in the editor
  // page; the frame only wraps the scrolling form body. No card chrome:
  // the properties panel already provides the surface and border, and form
  // fields are separated by 16px whitespace rather than nested containers.
  return <div className="flex flex-col gap-4">{children}</div>;
}

export function EditorCommon({
  editor,
  children,
  showTitle = true,
  showTimer,
  disabled = false,
}: {
  editor: SlideEditor;
  children?: ReactNode;
  showTitle?: boolean;
  showTimer?: boolean;
  disabled?: boolean;
}) {
  const displayTimer = showTimer ?? hasSlideTimer(editor.data.type);
  return (
    <>
      {showTitle && (
      <label className="flex flex-col gap-2 text-sm font-medium text-ink">
        {t("editor.title")}
        <Input
          size="sm"
          value={editor.title}
          disabled={disabled}
          onChange={(e) => editor.setTitle(e.target.value)}
        />
      </label>
      )}
      {displayTimer && (
      <label className="flex flex-col gap-2 text-sm font-medium text-ink">
        {t("editor.timer")}
        {/* Width lives on a wrapper: the shared Input is w-full by default
            and a conflicting width utility in className would resolve by
            stylesheet order, not class order. */}
        <div className="w-32">
          <Input
            size="sm"
            value={editor.timer}
            disabled={disabled}
            onChange={(e) => editor.setTimer(e.target.value)}
            inputMode="numeric"
            min={SLIDE_TIMER_MIN_SECONDS}
            max={SLIDE_TIMER_MAX_SECONDS}
            type="number"
            required
            step={1}
            aria-invalid={!editor.timerValid}
          />
        </div>
        <span className={editor.timerValid ? "text-xs font-normal text-ink-muted" : "text-xs font-normal text-danger"}>
          {t("editor.timer_hint")}
        </span>
      </label>
      )}
      {children}
    </>
  );
}

/** Options editor shared by quiz (checkbox = correct, multi allowed) and
 *  poll (plain). Deleting an option remaps the correct indexes so the
 *  associations stay valid and no index ever points outside the options. */
export function OptionsEditor({
  options,
  setOptions,
  correctIndexes,
  setCorrectIndexes,
  maxOptions,
  withCorrect,
  labels,
}: {
  options: string[];
  setOptions: (v: string[]) => void;
  correctIndexes?: number[];
  setCorrectIndexes?: (v: number[]) => void;
  maxOptions: number;
  withCorrect: boolean;
  labels: { options: string; addOption: string };
}) {
  const toggleCorrect = (i: number) => {
    if (!setCorrectIndexes || !correctIndexes) return;
    setCorrectIndexes(
      correctIndexes.includes(i)
        ? correctIndexes.filter((x) => x !== i)
        : [...correctIndexes, i],
    );
  };
  const deleteOption = (i: number) => {
    const next = options.filter((_, j) => j !== i);
    setOptions(next);
    if (setCorrectIndexes && correctIndexes) {
      // Remap: drop the deleted index, shift the ones above it down; never
      // leave an out-of-range index. Fall back to option 0 when the last
      // correct option was deleted (the slide still needs >= 1 to save).
      const remapped = correctIndexes
        .filter((x) => x !== i)
        .map((x) => (x > i ? x - 1 : x));
      setCorrectIndexes(remapped.length > 0 ? remapped : [0]);
    }
  };
  return (
    <div className="flex flex-col gap-2 text-sm font-medium text-ink">
      {labels.options}
      {options.map((opt, i) => (
        <div key={i} className="flex items-center gap-2">
          {withCorrect && (
            <input
              type="checkbox"
              aria-label={t("editor.correct_option", { n: i + 1 })}
              checked={correctIndexes?.includes(i) ?? false}
              onChange={() => toggleCorrect(i)}
              className="h-4 w-4 shrink-0 accent-primary"
            />
          )}
          <Input
            size="sm"
            value={opt}
            onChange={(e) => {
              const next = [...options];
              next[i] = e.target.value;
              setOptions(next);
            }}
            className="flex-1"
          />
          <IconButton
            type="button"
            size="sm"
            label={t("editor.delete")}
            disabled={options.length <= 2}
            onClick={() => deleteOption(i)}
            className="shrink-0 text-danger hover:bg-danger/10 hover:text-danger"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="h-4 w-4" aria-hidden="true">
              <path d="M18 6L6 18" />
              <path d="M6 6l12 12" />
            </svg>
          </IconButton>
        </div>
      ))}
      <Button
        type="button"
        disabled={options.length >= maxOptions}
        onClick={() => setOptions([...options, ""])}
        className="self-start"
        variant="outline"
        size="sm"
      >
        {labels.addOption}
      </Button>
    </div>
  );
}
