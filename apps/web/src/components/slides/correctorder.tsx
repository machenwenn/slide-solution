"use client";

import { useEffect, useRef, useState } from "react";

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
import { DndKit, DragOverlayCard } from "@slide-solution/ui";

import { EditorCommon, SlideEditorFrame, useSlideEditor } from "./editor";

import { RevealPending, shuffleIndexes } from "./shared";

import type { SlideComponents, SlideEditorProps, SlideViewProps } from "./types";

function CorrectOrderEditor({ deckId, slide }: SlideEditorProps) {
  const editor = useSlideEditor(deckId, slide);
  const { notify } = editor;
  const data = slide.data as CorrectOrderSlideData;
  const [question, setQuestion] = useState(data.question);
  const [statements, setStatements] = useState<string[]>([...data.statements]);
  useEffect(() => {
    notify(
      { type: "correctorder", question, statements },
      question.trim() !== "" && statements.every((s) => s.trim() !== ""),
    );
  }, [notify, question, statements]);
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
        <label className="flex flex-col gap-1 text-sm">
          {t("editor.question")}
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            className="rounded-control border border-line-strong bg-surface px-2 py-1 text-ink"
            rows={2}
          />
        </label>
        <div className="flex flex-col gap-1 text-sm">
          {t("editor.statements")}
          {statements.map((statement, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="w-5 text-right text-ink-muted">{i + 1}.</span>
              <input
                value={statement}
                onChange={(e) => {
                  const next = [...statements];
                  next[i] = e.target.value;
                  setStatements(next);
                }}
                className="flex-1 rounded-control border border-line-strong bg-surface px-2 py-1 text-ink"
              />
              <button
                type="button"
                disabled={i === 0}
                onClick={() => move(i, -1)}
                className="rounded-control border border-line-strong px-1 disabled:opacity-30"
              >
                {t("editor.up")}
              </button>
              <button
                type="button"
                disabled={i === statements.length - 1}
                onClick={() => move(i, 1)}
                className="rounded-control border border-line-strong px-1 disabled:opacity-30"
              >
                {t("editor.down")}
              </button>
              <button
                type="button"
                disabled={statements.length <= CORRECT_ORDER_MIN_STATEMENTS}
                onClick={() => setStatements(statements.filter((_, j) => j !== i))}
                className="rounded-control border border-line-strong px-1 text-danger disabled:opacity-30"
              >
                x
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={statements.length >= CORRECT_ORDER_MAX_STATEMENTS}
            onClick={() => setStatements([...statements, ""])}
            className="self-start rounded-control border border-line-strong bg-surface px-2 py-1 text-ink text-xs disabled:opacity-30"
          >
            {t("editor.add_statement")}
          </button>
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
          <li key={i} className="rounded border px-4 py-4 text-left text-lg sm:text-2xl">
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
      <button
        type="button"
        disabled={answered}
        onClick={() => onAnswer?.({ order: orderRef.current })}
        className="mt-4 rounded-pill bg-primary px-3 py-3 text-white disabled:opacity-50"
      >
        {t("play.submit")}
      </button>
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
      className={`rounded border px-4 py-3 text-left text-lg ${
        answered ? "opacity-50" : ""
      } ${selected ? "border-indigo-400 bg-gray-800" : ""} ${
        isDragging ? "opacity-40" : ""
      }`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        disabled={answered}
        onClick={onTap}
        className="block w-full cursor-move touch-none text-left"
      >
        <span className="mr-2 font-bold">{position + 1}.</span>
        {statement}
      </button>
      <span className="float-right -mt-9 flex gap-1">
        <button
          type="button"
          aria-label={t("editor.up")}
          disabled={answered || position === 0}
          onClick={() => onMove(-1)}
          className="rounded-control border border-line-strong px-2 py-0.5 text-sm text-ink transition-colors duration-fast hover:bg-surface-muted disabled:opacity-30"
        >
          ↑
        </button>
        <button
          type="button"
          aria-label={t("editor.down")}
          disabled={answered || isLast}
          onClick={() => onMove(1)}
          className="rounded-control border border-line-strong px-2 py-0.5 text-sm text-ink transition-colors duration-fast hover:bg-surface-muted disabled:opacity-30"
        >
          ↓
        </button>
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
          <li key={i} className="rounded-control border border-line-strong bg-surface px-2 py-1 text-ink text-sm">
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
