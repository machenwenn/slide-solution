"use client";

import { useEffect, useRef, type PointerEventHandler, type RefObject } from "react";
import { hasSlideTimer, slideDisplayTitle, slideTypeName, t } from "@slide-solution/shared";
import { SlideTypeIcon } from "@/components/slides/icons";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { DragEndEvent } from "@dnd-kit/core";
import { Button, DndKit, DragOverlayCard, useLocale, useSlideListSensors } from "@slide-solution/ui";
import type { DeckSlide } from "./editor-types";

function SortableSlideItem({
  slide,
  index,
  total,
  selected,
  hasProblem,
  onSelect,
  onMove,
  onDelete,
}: {
  slide: DeckSlide;
  index: number;
  total: number;
  selected: boolean;
  hasProblem: boolean;
  onSelect: () => void;
  onMove: (toIndex: number) => void;
  onDelete: () => void;
}) {
  useLocale();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: slide.id,
  });
  const itemRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    if (selected) itemRef.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  const pointerActivator: { onPointerDown?: PointerEventHandler<HTMLLIElement> } =
    listeners?.onPointerDown
      ? {
          onPointerDown: listeners.onPointerDown as PointerEventHandler<HTMLLIElement>,
        }
      : {};
  return (
    <li
      ref={(node) => {
        setNodeRef(node);
        itemRef.current = node;
      }}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...pointerActivator}
      className={`flex flex-col gap-1 rounded-control border p-2 text-sm transition-colors duration-fast min-[1200px]:min-h-28 ${
        isDragging ? "opacity-40" : ""
      } ${
        selected
          ? "border-primary bg-primary-soft"
          : "border-line bg-surface hover:bg-surface-muted"
      }`}
    >
      <div className="flex items-start gap-2">
        <div className="flex w-6 shrink-0 flex-col items-center gap-1 pt-1">
          <span
            className={`font-mono text-xs ${
              selected ? "font-bold text-primary" : "text-ink-muted"
            }`}
          >
            {index + 1}
          </span>
          <button
            type="button"
            aria-label={t("editor.drag_handle")}
            {...attributes}
            {...listeners}
            className="flex h-7 w-6 cursor-grab touch-none items-center justify-center rounded-control text-ink-muted transition-colors duration-fast hover:bg-surface-muted active:cursor-grabbing"
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
              <circle cx="9" cy="6" r="1.6" />
              <circle cx="15" cy="6" r="1.6" />
              <circle cx="9" cy="12" r="1.6" />
              <circle cx="15" cy="12" r="1.6" />
              <circle cx="9" cy="18" r="1.6" />
              <circle cx="15" cy="18" r="1.6" />
            </svg>
          </button>
        </div>
        <button
          type="button"
          onClick={onSelect}
          data-slide-row={slide.id}
          title={slideDisplayTitle(slide.data)}
          aria-label={t("editor.slide_row_label", {
            position: index + 1,
            type: slideTypeName(slide.type),
          })}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-control py-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
        >
          <SlideTypeIcon type={slide.type} className="h-9 w-9 shrink-0 text-ink-muted" />
          <span className="min-w-0 flex-1 break-words text-sm font-medium leading-snug text-ink">
            {slideTypeName(slide.type)}
          </span>
          {hasProblem && (
            <span className="shrink-0 text-danger" aria-hidden="true">
              ⚠
            </span>
          )}
          {hasSlideTimer(slide.data.type) && slide.timerSeconds != null && (
            <span className="shrink-0 font-mono text-xs text-ink-muted">{slide.timerSeconds}s</span>
          )}
        </button>
      </div>
      <div className="flex gap-1 pl-8" onPointerDown={(e) => e.stopPropagation()}>
        <button
          type="button"
          aria-label={t("editor.up")}
          disabled={index === 0}
          onClick={() => onMove(index - 1)}
          className="flex h-11 w-11 items-center justify-center rounded-control border border-line-strong text-ink-muted transition-colors duration-fast hover:bg-surface-muted disabled:opacity-30"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
            <path d="M18 15l-6-6-6 6" />
          </svg>
        </button>
        <button
          type="button"
          aria-label={t("editor.down")}
          disabled={index === total - 1}
          onClick={() => onMove(index + 1)}
          className="flex h-11 w-11 items-center justify-center rounded-control border border-line-strong text-ink-muted transition-colors duration-fast hover:bg-surface-muted disabled:opacity-30"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        <button
          type="button"
          aria-label={t("editor.delete")}
          onClick={onDelete}
          className="flex h-11 w-11 items-center justify-center rounded-control border border-line-strong text-danger transition-colors duration-fast hover:bg-danger/10"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden="true">
            <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
          </svg>
        </button>
      </div>
    </li>
  );
}

export function SlideNavList({
  slides,
  selectedId,
  hasProblem,
  onSelect,
  onMove,
  onDelete,
  onDragEnd,
  onAdd,
  addTriggerRef,
}: {
  slides: DeckSlide[];
  selectedId: string | null;
  hasProblem: (slideId: string) => boolean;
  onSelect: (slideId: string) => void;
  onMove: (slideId: string, toIndex: number) => void;
  onDelete: (slide: DeckSlide) => void;
  onDragEnd: (e: DragEndEvent) => void;
  onAdd: () => void;
  addTriggerRef: RefObject<HTMLButtonElement | null>;
}) {
  const sensors = useSlideListSensors();
  return (
    // The whole column scrolls (add button included): the scrollbar sits at
    // the right edge of the panel (replacing the old separator border) and
    // the content keeps an equal margin on both sides of the column.
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto min-[1200px]:pr-6">
      <div className="flex gap-2">
        <Button
          type="button"
          ref={addTriggerRef}
          onClick={onAdd}
          className="flex-1"
          icon={
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="h-4 w-4" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          }
        >
          {t("editor.add_slide_button")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled
          aria-label={t("editor.import_slides")}
          icon={
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
              <path d="M12 16V4" />
              <path d="m6 10 6-6 6 6" />
              <path d="M4 20h16" />
            </svg>
          }
        />
      </div>
      <DndKit
        sensors={sensors}
        onDragEnd={onDragEnd}
        overlay={(activeId) => {
          const s = slides.find((x) => x.id === activeId);
          return <DragOverlayCard>{s ? slideTypeName(s.type) : ""}</DragOverlayCard>;
        }}
      >
        <SortableContext items={slides.map((s) => s.id)} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col gap-1">
            {slides.map((slide, index) => (
              <SortableSlideItem
                key={slide.id}
                slide={slide}
                index={index}
                total={slides.length}
                selected={selectedId === slide.id}
                hasProblem={hasProblem(slide.id)}
                onSelect={() => onSelect(slide.id)}
                onMove={(toIndex) => onMove(slide.id, toIndex)}
                onDelete={() => onDelete(slide)}
              />
            ))}
            {slides.length === 0 && (
              <li className="text-sm text-ink-muted">{t("editor.no_slides")}</li>
            )}
          </ul>
        </SortableContext>
      </DndKit>
      <button
        type="button"
        disabled
        aria-label={t("editor.grid_view")}
        title={t("editor.grid_view")}
        className="flex h-9 w-full items-center justify-center rounded-control border border-line-strong px-2 py-1 text-ink transition-colors duration-fast hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-40"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4" aria-hidden="true">
          <rect x="3" y="3" width="7" height="7" rx="1" />
          <rect x="14" y="3" width="7" height="7" rx="1" />
          <rect x="3" y="14" width="7" height="7" rx="1" />
          <rect x="14" y="14" width="7" height="7" rx="1" />
        </svg>
      </button>
    </div>
  );
}
