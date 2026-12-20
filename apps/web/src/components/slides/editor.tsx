"use client";

import { useState, type ReactNode } from "react";
import { effectiveSlideTimer, slideTimerSchema, SLIDE_TIMER_MAX_SECONDS, SLIDE_TIMER_MIN_SECONDS, t, type SlideData } from "@slide-solution/shared";
import { trpc } from "@/lib/trpc";
import type { EditorSlide } from "./types";

// Shared editor plumbing: title + timer fields and the save mutation, so
// each slide type's editor only renders its own fields.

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
  const utils = trpc.useUtils();
  const [title, setTitle] = useState(slide.data.title);
  const [timer, setTimer] = useState(String(effectiveSlideTimer(slide.type, slide.timerSeconds) ?? ""));
  const timerValid = opts?.noTimer || slideTimerSchema.safeParse(Number(timer)).success;
  const update = trpc.decks.updateSlide.useMutation({
    onSuccess: () => utils.decks.get.invalidate({ id: deckId }),
  });
  const save = (data: SlideDataWithoutTitle) => {
    // The discriminated union is re-narrowed server-side by slideDataSchema;
    // here we only merge the shared title field into the type-specific data.
    if (!timerValid) return;
    update.mutate({
      deckId,
      slideId: slide.id,
      data: { ...data, title },
      timerSeconds: opts?.noTimer ? null : Number(timer),
    });
  };
  return { title, setTitle, timer, setTimer, timerValid, save, update };
}

export type SlideEditor = ReturnType<typeof useSlideEditor>;

export function SlideEditorFrame({
  slide,
  children,
}: {
  slide: EditorSlide;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 rounded border p-4">
      <div className="text-sm font-semibold capitalize">
        {t("editor.slide_type", { type: slide.type })}
      </div>
      {children}
    </div>
  );
}

export function EditorCommon({
  editor,
  onSave,
  children,
  showTitle = true,
  showTimer = true,
}: {
  editor: SlideEditor;
  onSave: () => void;
  children?: ReactNode;
  showTitle?: boolean;
  showTimer?: boolean;
}) {
  return (
    <>
      {showTitle && (
      <label className="flex flex-col gap-1 text-sm">
        {t("editor.title")}
        <input
          value={editor.title}
          onChange={(e) => editor.setTitle(e.target.value)}
          className="rounded border px-2 py-1"
        />
      </label>
      )}
      {showTimer && (
      <label className="flex flex-col gap-1 text-sm">
        {t("editor.timer")}
        <input
          value={editor.timer}
          onChange={(e) => editor.setTimer(e.target.value)}
          inputMode="numeric"
          min={SLIDE_TIMER_MIN_SECONDS}
          max={SLIDE_TIMER_MAX_SECONDS}
          type="number"
          required
          step={1}
          aria-invalid={!editor.timerValid}
          className="w-32 rounded border px-2 py-1"
        />
        <span className={editor.timerValid ? "text-xs" : "text-xs text-red-500"}>
          {t("editor.timer_hint")}
        </span>
      </label>
      )}
      {children}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onSave}
          disabled={!editor.timerValid || editor.update.isPending}
          className="rounded bg-gray-100 px-3 py-1 text-gray-900 disabled:opacity-50"
        >
          {t("editor.save")}
        </button>
        {editor.update.error && (
          <span className="text-sm text-red-400">{editor.update.error.message}</span>
        )}
        {editor.update.isSuccess && <span className="text-sm text-green-400">{t("editor.saved")}</span>}
      </div>
    </>
  );
}

/** Options editor shared by quiz (radio = correct) and poll (plain). */
export function OptionsEditor({
  options,
  setOptions,
  correctIndex,
  setCorrectIndex,
  maxOptions,
  withCorrect,
  labels,
}: {
  options: string[];
  setOptions: (v: string[]) => void;
  correctIndex: number;
  setCorrectIndex: (v: number) => void;
  maxOptions: number;
  withCorrect: boolean;
  labels: { options: string; addOption: string };
}) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      {labels.options}
      {options.map((opt, i) => (
        <div key={i} className="flex items-center gap-2">
          {withCorrect && (
            <input
              type="radio"
              name="correct"
              checked={correctIndex === i}
              onChange={() => setCorrectIndex(i)}
            />
          )}
          <input
            value={opt}
            onChange={(e) => {
              const next = [...options];
              next[i] = e.target.value;
              setOptions(next);
            }}
            className="flex-1 rounded border px-2 py-1"
          />
          <button
            type="button"
            disabled={options.length <= 2}
            onClick={() => {
              const next = options.filter((_, j) => j !== i);
              setOptions(next);
              if (correctIndex >= next.length) setCorrectIndex(0);
            }}
            className="rounded border px-1 text-red-400 disabled:opacity-30"
          >
            x
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={options.length >= maxOptions}
        onClick={() => setOptions([...options, ""])}
        className="self-start rounded border px-2 py-1 text-xs disabled:opacity-30"
      >
        {labels.addOption}
      </button>
    </div>
  );
}
