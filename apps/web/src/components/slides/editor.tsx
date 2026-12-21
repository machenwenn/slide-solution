"use client";

import { useState, type ReactNode } from "react";
import { effectiveSlideTimer, slideTimerSchema, SLIDE_TIMER_MAX_SECONDS, SLIDE_TIMER_MIN_SECONDS, t, type SlideData } from "@slide-solution/shared";
import { trpc } from "@/lib/trpc";
import { Button, Card, Input } from "@slide-solution/ui";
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
    <Card className="flex flex-col gap-3">
      <div className="text-sm font-semibold capitalize text-ink">
        {t("editor.slide_type", { type: slide.type })}
      </div>
      {children}
    </Card>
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
      <div className="flex items-center gap-2">
        <Button
          type="button"
          onClick={onSave}
          disabled={!editor.timerValid || editor.update.isPending}
          loading={editor.update.isPending}
        >
          {t("editor.save")}
        </Button>
        {editor.update.error && (
          <span role="alert" className="text-sm text-danger">{editor.update.error.message}</span>
        )}
        {editor.update.isSuccess && <span className="text-sm text-success">{t("editor.saved")}</span>}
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
    <div className="flex flex-col gap-1 text-sm text-ink">
      {labels.options}
      {options.map((opt, i) => (
        <div key={i} className="flex items-center gap-2">
          {withCorrect && (
            <input
              type="radio"
              name="correct"
              checked={correctIndex === i}
              onChange={() => setCorrectIndex(i)}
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
            onClick={() => {
              const next = options.filter((_, j) => j !== i);
              setOptions(next);
              if (correctIndex >= next.length) setCorrectIndex(0);
            }}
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
