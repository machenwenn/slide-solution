"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { effectiveSlideTimer, slideDataSchema, slideTimerSchema, SLIDE_TIMER_MAX_SECONDS, SLIDE_TIMER_MIN_SECONDS, t, type SlideData } from "@slide-solution/shared";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { Button, Card, Input } from "@slide-solution/ui";
import type { EditorSlide } from "./types";

// Shared editor plumbing: title + timer fields bound to the draft controller.
// There is no save button anymore: every keystroke updates the local draft
// (and the preview immediately) and the controller persists valid changes
// after a debounce. Invalid intermediate states are kept locally and never
// replace the last valid value in the database.

// Omit distributes over the SlideData union so each call site can pass only
// its own type's fields (excess property checks stay per-member).
type SlideDataWithoutTitle = SlideData extends infer D
  ? D extends SlideData
    ? Omit<D, "title">
    : never
  : never;

export function useSlideEditor(
  deckId: string,
  slide: EditorSlide,
  opts?: { noTimer?: boolean },
) {
  const { store } = useDeckDraft();
  const [title, setTitle] = useState(slide.data.title);
  const [timer, setTimer] = useState(String(effectiveSlideTimer(slide.type, slide.timerSeconds) ?? ""));
  const timerValid = opts?.noTimer || slideTimerSchema.safeParse(Number(timer)).success;
  // Latest type-specific payload pushed by the concrete editor; re-emitted
  // when the shared title/timer fields change.
  const lastDataRef = useRef<{ data: SlideDataWithoutTitle; valid: boolean } | null>(null);

  const emit = useCallback(() => {
    const entry = lastDataRef.current;
    if (!entry) return;
    const timerSeconds = opts?.noTimer ? null : Number(timer);
    // The discriminated union is re-narrowed server-side by slideDataSchema;
    // here we only merge the shared title field into the type-specific data.
    // Validity mirrors the server schema exactly (single source of truth):
    // an invalid intermediate state never replaces the last valid value.
    const merged = { ...entry.data, title };
    const schemaValid = slideDataSchema.safeParse(merged).success;
    store.setSlideData(
      slide.id,
      merged,
      timerSeconds,
      entry.valid && timerValid && schemaValid,
    );
  }, [store, slide.id, title, timer, timerValid, opts?.noTimer]);

  // Re-emit the last payload when title/timer change. On mount lastDataRef
  // is still null: nothing is written when the editor opens.
  useEffect(() => {
    emit();
  }, [emit]);

  /** Called by the concrete type editor whenever its own fields change. */
  const notify = useCallback(
    (data: SlideDataWithoutTitle, valid = true) => {
      lastDataRef.current = { data, valid };
      emit();
    },
    [emit],
  );

  return { title, setTitle, timer, setTimer, timerValid, notify };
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
  // page; the frame only wraps the scrolling form body.
  return (
    <Card className="flex flex-col gap-3 border-0 p-0 shadow-none">
      {children}
    </Card>
  );
}

export function EditorCommon({
  editor,
  children,
  showTitle = true,
  showTimer = true,
}: {
  editor: SlideEditor;
  children?: ReactNode;
  showTitle?: boolean;
  showTimer?: boolean;
}) {
  return (
    <>
      {showTitle && (
      <label className="flex flex-col gap-1 text-sm">
        {t("editor.title")}
        <Input
          value={editor.title}
          onChange={(e) => editor.setTitle(e.target.value)}
        />
      </label>
      )}
      {showTimer && (
      <label className="flex flex-col gap-1 text-sm">
        {t("editor.timer")}
        <Input
          value={editor.timer}
          onChange={(e) => editor.setTimer(e.target.value)}
          inputMode="numeric"
          min={SLIDE_TIMER_MIN_SECONDS}
          max={SLIDE_TIMER_MAX_SECONDS}
          type="number"
          required
          step={1}
          aria-invalid={!editor.timerValid}
          className="w-32"
        />
        <span className={editor.timerValid ? "text-xs text-ink-muted" : "text-xs text-danger"}>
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
    <div className="flex flex-col gap-1 text-sm text-ink">
      {labels.options}
      {options.map((opt, i) => (
        <div key={i} className="flex items-center gap-2">
          {withCorrect && (
            <input
              type="checkbox"
              aria-label={t("editor.correct_option", { n: i + 1 })}
              checked={correctIndexes?.includes(i) ?? false}
              onChange={() => toggleCorrect(i)}
              className="h-4 w-4 accent-primary"
            />
          )}
          <Input
            value={opt}
            onChange={(e) => {
              const next = [...options];
              next[i] = e.target.value;
              setOptions(next);
            }}
            className="flex-1"
          />
          <button
            type="button"
            disabled={options.length <= 2}
            onClick={() => deleteOption(i)}
            className="rounded-control border border-line-strong px-1 text-danger transition-colors duration-fast hover:bg-danger/10 disabled:opacity-30"
          >
            ×
          </button>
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
