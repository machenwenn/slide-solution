"use client";

import { useRef, useState } from "react";

import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  CORRECT_ORDER_MAX_STATEMENTS,
  CORRECT_ORDER_MIN_STATEMENTS,
  moveItem,
  t,
  tPlural,
  type CorrectOrderAggregate,
  type CorrectOrderSlideData,
  slideHeadingTitle,
} from "@slide-solution/shared";
import { Button, DndKit, DragOverlayCard, IconButton, Input, Textarea } from "@slide-solution/ui";

import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";

import { RevealPending, shuffleIndexes } from "./shared";

import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function CorrectOrderEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const data = editor.data as CorrectOrderSlideData;
  const question = data.question;
  const statements = data.statements;
  const setStatements = (v: string[]) => editor.update({ statements: v });
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= statements.length) return;
    const next = [...statements];
    [next[i], next[j]] = [next[j] as string, next[i] as string];
    setStatements(next);
  };
  return (
    <SlideEditorFrame slide={slide}>
      <EditorCommon editor={editor} showTitle={false}>
        <label className="flex flex-col gap-2 text-sm font-medium text-ink">
          {t("editor.question")}
          <Textarea
            size="sm"
            value={question}
            onChange={(e) => editor.update({ question: e.target.value })}
            rows={2}
          />
        </label>
        <div className="flex flex-col gap-2 text-sm">
          {t("editor.statements")}
          {statements.map((statement, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="w-5 text-right text-ink-muted">{i + 1}.</span>
              <Input
                size="sm"
                value={statement}
                onChange={(e) => {
                  const next = [...statements];
                  next[i] = e.target.value;
                  setStatements(next);
                }}
                className="flex-1"
              />
              <IconButton
                type="button"
                size="sm"
                label={t("editor.up")}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
                  <path d="M18 15l-6-6-6 6" />
                </svg>
              </IconButton>
              <IconButton
                type="button"
                size="sm"
                label={t("editor.down")}
                disabled={i === statements.length - 1}
                onClick={() => move(i, 1)}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </IconButton>
              <IconButton
                type="button"
                size="sm"
                label={t("editor.delete")}
                disabled={statements.length <= CORRECT_ORDER_MIN_STATEMENTS}
                onClick={() => setStatements(statements.filter((_, j) => j !== i))}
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
            variant="outline"
            size="sm"
            className="self-start"
            disabled={statements.length >= CORRECT_ORDER_MAX_STATEMENTS}
            onClick={() => setStatements([...statements, ""])}
          >
            {t("editor.add_statement")}
          </Button>
        </div>
      </EditorCommon>
    </SlideEditorFrame>
  );
}

function correctOrderAggregate(results: SlideViewProps["results"]): CorrectOrderAggregate | null {
  return results?.aggregate?.type === "correctorder" ? results.aggregate : null;
}

function statementsOf(slide: SlideViewProps["slide"]): string[] {
  const data = slide.data as Partial<CorrectOrderSlideData>;
  return Array.isArray(data.statements) ? data.statements : [];
}

function CorrectOrderProjector({ slide, phase, results }: SlideViewProps) {
  const co = slide.data as CorrectOrderSlideData;
  const agg = correctOrderAggregate(results);
  const statements = statementsOf(slide);
  if (phase === "reveal" && agg) {
    return (
      <>
        <h1 className="text-3xl font-bold sm:text-5xl">{co.question}</h1>
        <p className="mt-6 text-2xl">
          {tPlural("play.correct_count", agg.correctCount)} / {agg.total}
        </p>
        <ol className="mt-4 flex w-full max-w-2xl flex-col gap-2">
          {statements.map((s, i) => (
            <li key={i} className="rounded-card border border-line bg-surface px-4 py-3 text-ink text-left text-xl">
              <span className="mr-2 font-bold">{i + 1}.</span>
              {s}
            </li>
          ))}
        </ol>
      </>
    );
  }
  return (
    <>
      <h1 className="text-3xl font-bold sm:text-5xl">{slideHeadingTitle(slide.data, co.question)}</h1>
      <ol className="mt-8 flex w-full max-w-2xl flex-col gap-3">
        {statements.map((s, i) => (
          <li key={i} className="rounded-control border border-line bg-surface px-4 py-4 text-left text-lg sm:text-2xl">
            {s}
          </li>
        ))}
      </ol>
    </>
  );
}

function CorrectOrderPlayer(props: SlideViewProps) {
  // The interactive drag&drop (with its shuffle hooks) is mounted ONLY in
  // "show". In reveal the server mask already serves the statements in the
  // canonical order, and the player gets a non-interactive correction view —
  // never a re-shuffled form.
  if (props.phase === "reveal") return <CorrectOrderReveal {...props} />;
  return <CorrectOrderForm {...props} />;
}

function CorrectOrderReveal({ slide, results, answered }: SlideViewProps) {
  const co = slide.data as CorrectOrderSlideData;
  const agg = correctOrderAggregate(results);
  // In reveal, slide.data.statements is the canonical order (server mask).
  const statements = statementsOf(slide);
  return (
    <div className="mt-6">
      <h1 className="text-xl font-bold text-ink">{slideHeadingTitle(slide.data, t("play.question_fallback"))}</h1>
      <p className="mt-2 text-lg text-ink">{co.question}</p>
      {agg ? (
        <>
          <p className="mt-2 text-lg text-ink">
            {tPlural("play.correct_count", agg.correctCount)} / {agg.total}
          </p>
          <ol className="mt-4 flex flex-col gap-2">
            {statements.map((s, i) => (
              <li
                key={i}
                className="rounded-control border border-line bg-surface px-4 py-3 text-left text-lg text-ink"
              >
                <span className="mr-2 font-bold">{i + 1}.</span>
                {s}
              </li>
            ))}
          </ol>
        </>
      ) : (
        <RevealPending />
      )}
      {answered && <p className="mt-3 text-success">{t("play.answer_submitted")}</p>}
    </div>
  );
}

function CorrectOrderForm({ slide, onAnswer, answered }: SlideViewProps) {
  const co = slide.data as CorrectOrderSlideData;
  // Statements arrive shuffled by the server mask; on top of that, each
  // participant gets a random display order (client-side, display-only).
  // `order` tracks masked display indexes in the player's current arrangement
  // and is submitted as the payload.
  const statements = statementsOf(slide);
  const [order, setOrder] = useState<number[]>(() => shuffleIndexes(statements.length));
  // Ref mirrors `order` synchronously so the Submit payload never races the
  // last drop (dnd-kit keeps document listeners ~50ms after mouseup).
  const orderRef = useRef<number[]>(order);
  // Tap-to-move and up/down buttons remain as accessible alternatives to the
  // real drag&drop (dnd-kit: PointerSensor mouse, TouchSensor hold-to-drag,
  // KeyboardSensor arrows).
  const [selected, setSelected] = useState<number | null>(null);
  const tapItem = (position: number) => {
    if (answered) return;
    if (selected === null) {
      setSelected(position);
      return;
    }
    if (selected === position) {
      setSelected(null);
      return;
    }
    const next = moveItem(orderRef.current, selected, position); orderRef.current = next; setOrder(next);
    setSelected(null);
  };
  const moveBy = (position: number, dir: -1 | 1) => {
    if (answered) return;
    const next = moveItem(orderRef.current, position, position + dir); orderRef.current = next; setOrder(next);
  };
  return (
    <div className="mt-6">
      <h1 className="text-xl font-bold text-ink">{slideHeadingTitle(slide.data, t("play.question_fallback"))}</h1>
      <p className="mt-2 text-lg text-ink">{co.question}</p>
      <p className="mt-1 text-sm text-ink-muted">{t("play.drag_hint")}</p>
      <DndKit
        onDragEnd={(e) => {
          const { active, over } = e;
          if (!over || active.id === over.id) return;
          const from = order.indexOf(Number(active.id));
          const to = order.indexOf(Number(over.id));
          if (from >= 0 && to >= 0) { const next = moveItem(orderRef.current, from, to); orderRef.current = next; setOrder(next); }
        }}
        overlay={(id) => <DragOverlayCard>{statements[Number(id)]}</DragOverlayCard>}
      >
        <SortableContext items={order} strategy={verticalListSortingStrategy}>
          <ol className="mt-4 flex flex-col gap-2">
            {order.map((displayIndex, position) => (
              <SortableRow
                key={displayIndex}
                id={displayIndex}
                position={position}
                isLast={position === order.length - 1}
                statement={statements[displayIndex] ?? ""}
                answered={answered}
                selected={selected === position}
                onTap={() => tapItem(position)}
                onMove={(dir) => moveBy(position, dir)}
              />
            ))}
          </ol>
        </SortableContext>
      </DndKit>
      <Button
        type="button"
        className="mt-4"
        disabled={answered}
        onClick={() => onAnswer?.({ order: orderRef.current })}
      >
        {t("play.submit")}
      </Button>
      {answered && <p className="mt-3 text-success">{t("play.answer_submitted")}</p>}
    </div>
  );
}

// One sortable row. The drag listeners live on the main button only, so the
// up/down buttons keep working as plain clicks (accessibility alternative).
function SortableRow({
  id,
  position,
  isLast,
  statement,
  answered,
  selected,
  onTap,
  onMove,
}: {
  id: number;
  position: number;
  isLast: boolean;
  statement: string;
  answered?: boolean;
  selected: boolean;
  onTap: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: answered,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-2 rounded-control border px-4 py-3 text-left text-lg ${
        answered ? "opacity-50" : ""
      } ${selected ? "border-primary bg-primary-soft" : "border-line bg-surface"} ${
        isDragging ? "opacity-40" : ""
      }`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        disabled={answered}
        onClick={onTap}
        className="min-w-0 flex-1 cursor-move touch-none text-left"
      >
        <span className="mr-2 font-bold">{position + 1}.</span>
        {statement}
      </button>
      <span className="flex shrink-0 gap-2">
        <IconButton
          type="button"
          label={t("editor.up")}
          disabled={answered || position === 0}
          onClick={() => onMove(-1)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
            <path d="M18 15l-6-6-6 6" />
          </svg>
        </IconButton>
        <IconButton
          type="button"
          label={t("editor.down")}
          disabled={answered || isLast}
          onClick={() => onMove(1)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </IconButton>
      </span>
    </li>
  );
}

function CorrectOrderHost({ slide }: SlideViewProps) {
  const co = slide.data as CorrectOrderSlideData;
  const statements = statementsOf(slide);
  return (
    <div className="mt-1">
      <p>{co.question}</p>
      <ol className="mt-2 flex flex-col gap-1">
        {statements.map((s, i) => (
          <li key={i} className="rounded-control border border-line bg-surface px-2 py-1 text-ink text-sm">
            {i + 1}. {s}
          </li>
        ))}
      </ol>
    </div>
  );
}

export const correctOrderSlide: SlideComponents = {
  editor: CorrectOrderEditor,
  projector: CorrectOrderProjector,
  player: CorrectOrderPlayer,
  host: CorrectOrderHost,
};
