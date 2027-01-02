"use client";

import { useEffect, useRef, type PointerEventHandler, type RefObject } from "react";
import { hasSlideTimer, slideDisplayTitle, slideTypeName, t } from "@slide-solution/shared";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { DragEndEvent } from "@dnd-kit/core";
import { Button, DndKit, DragOverlayCard, IconButton, useLocale, useSlideListSensors } from "@slide-solution/ui";
import { GRID_OVERLAY_ID, type DeckSlide } from "./editor-types";
import { slideTileKind, tileShowsTypeName } from "./slide-tile-kind";
import { SlideTileVisual } from "./slide-tile-visual";
import { SlideActionsMenu } from "./slide-actions-menu";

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
  const suppressClickRef = useRef(false);
  useEffect(() => {
    if (selected) itemRef.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  useEffect(() => {
    if (isDragging) {
      suppressClickRef.current = true;
      return;
    }
    if (!suppressClickRef.current) return;
    const frame = requestAnimationFrame(() => { suppressClickRef.current = false; });
    return () => cancelAnimationFrame(frame);
  }, [isDragging]);
  const pointerActivator: { onPointerDown?: PointerEventHandler<HTMLLIElement> } =
    listeners?.onPointerDown
      ? {
          onPointerDown: listeners.onPointerDown as PointerEventHandler<HTMLLIElement>,
        }
      : {};
  const showTypeName = tileShowsTypeName(slideTileKind(slide.type, slide.data));
  const typeName = slideTypeName(slide.type);
  const rowLabel = t("editor.slide_row_label", { position: index + 1, type: typeName });
  const actionsLabel = t("editor.slide_actions_label", { position: index + 1, type: typeName });
  return (
    <li
      ref={(node) => {
        setNodeRef(node);
        itemRef.current = node;
      }}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      {...pointerActivator}
      onClickCapture={(event) => {
        if (!suppressClickRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        suppressClickRef.current = false;
      }}
      className={`relative aspect-video w-full max-w-48 min-h-0 flex-none self-center overflow-visible rounded-stage p-0 text-sm transition-shadow ${
        isDragging ? "opacity-40" : ""
      } ${
        selected
          ? "ring-2 ring-primary ring-inset"
          : "ring-1 ring-line ring-inset hover:ring-primary/60"
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        data-slide-row={slide.id}
        title={slideDisplayTitle(slide.data)}
        aria-label={rowLabel}
        aria-current={selected ? "true" : undefined}
        className="absolute inset-0 block h-full w-full rounded-stage p-0 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
      >
        <span data-slide-preview className="block h-full w-full overflow-hidden rounded-stage border border-line bg-white p-0">
          <SlideTileVisual slide={slide} className="h-full w-full" />
        </span>
        <span className={`pointer-events-none absolute left-1 top-1 flex items-center gap-1 rounded-sm bg-surface/90 px-1.5 py-0.5 font-mono text-xs ${
          selected ? "font-bold text-primary" : "text-ink-muted"
        }`}
        >
          {index + 1}
          {hasProblem && <span className="text-danger" aria-hidden="true">⚠</span>}
        </span>
        {showTypeName && (
          <span className="pointer-events-none absolute left-12 right-12 top-1 truncate rounded-sm bg-surface/90 px-1 text-center text-xs font-medium text-ink">
            {typeName}
          </span>
        )}
        {hasSlideTimer(slide.data.type) && slide.timerSeconds != null && (
          <span className="pointer-events-none absolute bottom-1 left-1 rounded-sm bg-surface/90 px-1.5 py-0.5 font-mono text-xs text-ink-muted">
            {slide.timerSeconds}s
          </span>
        )}
      </button>
      <SlideActionsMenu
        slideId={slide.id}
        label={actionsLabel}
        index={index}
        total={total}
        onMove={onMove}
        onDelete={onDelete}
      />
      <div
        className="absolute bottom-1 right-1 z-20"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <IconButton
          label={t("editor.drag_handle")}
          {...attributes}
          {...listeners}
          className="cursor-grab touch-none border border-line bg-surface/95 active:cursor-grabbing"
        >
          <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
            <circle cx="9" cy="6" r="1.6" />
            <circle cx="15" cy="6" r="1.6" />
            <circle cx="9" cy="12" r="1.6" />
            <circle cx="15" cy="12" r="1.6" />
            <circle cx="9" cy="18" r="1.6" />
            <circle cx="15" cy="18" r="1.6" />
          </svg>
        </IconButton>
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
  onOpenGrid,
  gridToggleRef,
  gridOpen = false,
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
  onOpenGrid: () => void;
  gridToggleRef: RefObject<HTMLButtonElement | null>;
  gridOpen?: boolean;
}) {
  const sensors = useSlideListSensors();
  return (
    // The list alone scrolls; the add row and the grid toggle stay reachable
    // without scrolling to the last slide. The scrollbar sits at the right
    // edge of the panel and the content keeps an equal margin on both sides.
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex shrink-0 gap-2 pr-4">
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
      <div className="min-h-0 flex-1 overflow-y-auto pr-4">
        <DndKit
          sensors={sensors}
          onDragEnd={onDragEnd}
          overlay={(activeId) => {
            const s = slides.find((x) => x.id === activeId);
            return <DragOverlayCard>{s ? slideTypeName(s.type) : ""}</DragOverlayCard>;
          }}
        >
          <SortableContext items={slides.map((s) => s.id)} strategy={verticalListSortingStrategy}>
            <ul className="flex w-full flex-col items-center gap-2">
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
                <li className="w-full p-4 text-center text-sm text-ink-muted">{t("editor.no_slides")}</li>
              )}
            </ul>
          </SortableContext>
        </DndKit>
      </div>
      <div className="shrink-0 pr-4">
        <button
          type="button"
          ref={gridToggleRef}
          onClick={onOpenGrid}
          aria-label={t("editor.grid_view")}
          title={t("editor.grid_view")}
          aria-expanded={gridOpen}
          aria-controls={GRID_OVERLAY_ID}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-control border border-line-strong px-2 py-1 text-ink transition-colors duration-fast hover:bg-surface-muted"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4" aria-hidden="true">
            <rect x="3" y="3" width="7" height="7" rx="1" />
            <rect x="14" y="3" width="7" height="7" rx="1" />
            <rect x="3" y="14" width="7" height="7" rx="1" />
            <rect x="14" y="14" width="7" height="7" rx="1" />
          </svg>
          <span className="text-sm font-medium">{t("editor.grid_view")}</span>
        </button>
      </div>
    </div>
  );
}
