"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEventHandler,
  type RefObject,
} from "react";
import { hasSlideTimer, slideDisplayTitle, slideTypeName, t } from "@slide-solution/shared";
import { rectSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS as DndCSS } from "@dnd-kit/utilities";
import type { DragEndEvent } from "@dnd-kit/core";
import { Button, DndKit, DragOverlayCard, useLocale, useSlideListSensors } from "@slide-solution/ui";
import { GRID_OVERLAY_ID, type DeckSlide } from "./editor-types";
import { gridColumnCount } from "./grid-layout";
import { slideTileKind, tileShowsTypeName } from "./slide-tile-kind";
import { SlideTileVisual } from "./slide-tile-visual";
import { useMediaQuery } from "./use-media-query";

// Viewport-filling grid layer (DESIGN.md panel timing: 200ms). The layer
// animates alone — the stage, portals and body are never transformed.
// Selection commits immediately; the visual exit finishes on a
// non-interactive layer. Reduced motion switches instantly.

const TRANSITION_MS = 200;

// Layout-phase measurement must not warn during server rendering.
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

function SortableGridTile({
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
  const pointerActivator: { onPointerDown?: PointerEventHandler<HTMLLIElement> } =
    listeners?.onPointerDown
      ? { onPointerDown: listeners.onPointerDown as PointerEventHandler<HTMLLIElement> }
      : {};
  const showTypeName = tileShowsTypeName(slideTileKind(slide.type, slide.data));
  return (
    <li
      ref={setNodeRef}
      style={{ transform: DndCSS.Transform.toString(transform), transition }}
      {...pointerActivator}
      className={`flex flex-col gap-1 rounded-control border p-2 text-sm transition-colors duration-fast ${
        isDragging ? "opacity-40" : ""
      } ${
        selected
          ? "border-primary bg-primary-soft"
          : "border-line bg-surface hover:bg-surface-muted"
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        data-slide-row={slide.id}
        data-grid-tile={slide.id}
        title={slideDisplayTitle(slide.data)}
        aria-label={t("editor.slide_row_label", {
          position: index + 1,
          type: slideTypeName(slide.type),
        })}
        aria-current={selected ? "true" : undefined}
        className="flex min-w-0 flex-col gap-1 rounded-control text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      >
        <span data-slide-preview className="aspect-video block w-full overflow-hidden rounded-stage border border-line bg-white">
          <SlideTileVisual slide={slide} className="h-full w-full" />
        </span>
        <span className="flex items-center gap-2 px-1 pb-1">
          <span
            className={`font-mono text-xs ${
              selected ? "font-bold text-primary" : "text-ink-muted"
            }`}
          >
            {index + 1}
          </span>
          {selected && (
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-3.5 w-3.5 shrink-0 text-primary"
              aria-hidden="true"
            >
              <path d="m5 13 4 4L19 7" />
            </svg>
          )}
          {showTypeName ? (
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
              {slideTypeName(slide.type)}
            </span>
          ) : (
            <span className="min-w-0 flex-1" />
          )}
          {hasProblem && (
            <span className="shrink-0 text-danger" aria-hidden="true">
              ⚠
            </span>
          )}
          {hasSlideTimer(slide.data.type) && slide.timerSeconds != null && (
            <span className="shrink-0 font-mono text-xs text-ink-muted">{slide.timerSeconds}s</span>
          )}
        </span>
      </button>
      <div className="flex items-center gap-1" onPointerDown={(e) => e.stopPropagation()}>
        <button
          type="button"
          aria-label={t("editor.drag_handle")}
          {...attributes}
          {...listeners}
          className="flex h-11 w-11 cursor-grab touch-none items-center justify-center rounded-control border border-line-strong text-ink-muted transition-colors duration-fast hover:bg-surface-muted active:cursor-grabbing"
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

export interface SlideGridOverlayProps {
  readonly open: boolean;
  readonly title: string;
  readonly slides: DeckSlide[];
  readonly selectedId: string | null;
  readonly hasProblem: (slideId: string) => boolean;
  readonly onSelect: (slideId: string) => void;
  readonly onClose: () => void;
  readonly onMove: (slideId: string, toIndex: number) => void;
  readonly onDelete: (slide: DeckSlide) => void;
  readonly onDragEnd: (e: DragEndEvent) => void;
  readonly onAdd: () => void;
  readonly addTriggerRef: RefObject<HTMLButtonElement | null>;
  /** True while a higher dialog owns Escape (add modal, exit dialog). */
  readonly escapeDisabled: boolean;
}

export function SlideGridOverlay({
  open,
  title,
  slides,
  selectedId,
  hasProblem,
  onSelect,
  onClose,
  onMove,
  onDelete,
  onDragEnd,
  onAdd,
  addTriggerRef,
  escapeDisabled,
}: SlideGridOverlayProps) {
  useLocale();
  const sensors = useSlideListSensors();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const layerRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const measureRef = useRef<HTMLUListElement>(null);
  const [rendered, setRendered] = useState(open);
  const [shown, setShown] = useState(false);
  const [columns, setColumns] = useState(1);
  // Latest-value refs keep the document listeners stable across renders.
  const escapeDisabledRef = useRef(escapeDisabled);
  const onCloseRef = useRef(onClose);
  const dragActiveRef = useRef(false);
  const pendingDeleteRef = useRef<{ id: string; index: number } | null>(null);
  useEffect(() => {
    escapeDisabledRef.current = escapeDisabled;
    onCloseRef.current = onClose;
  });

  // Open/close lifecycle: last intent wins, stale completion callbacks are
  // cancelled on rapid toggles, and a missing transitionend is covered by
  // the timeout fallback.
  useEffect(() => {
    if (open) {
      setRendered(true);
      if (reducedMotion) {
        setShown(true);
        return;
      }
      let inner = 0;
      const outer = requestAnimationFrame(() => {
        inner = requestAnimationFrame(() => setShown(true));
      });
      return () => {
        cancelAnimationFrame(outer);
        cancelAnimationFrame(inner);
      };
    }
    setShown(false);
    if (reducedMotion) {
      setRendered(false);
      return;
    }
    const timeout = setTimeout(() => setRendered(false), TRANSITION_MS);
    return () => clearTimeout(timeout);
  }, [open, reducedMotion]);

  // Column count follows the usable width (after padding and scrollbar) and
  // recomputes on resize, rotate and zoom while the mode is preserved. The
  // first measurement runs in the layout phase so the opening paint already
  // uses the right column count.
  useIsomorphicLayoutEffect(() => {
    if (!rendered) return;
    const element = measureRef.current;
    if (!element) return;
    const update = () => setColumns(gridColumnCount(element.clientWidth));
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [rendered, slides.length]);

  // Modal behavior while open: focus moves to the selected tile (revealed
  // first) or the first tile or the close control, Tab is trapped inside,
  // Escape closes only the topmost interaction. The editor root is already
  // height-locked and overflow-hidden, so the document cannot scroll behind
  // the layer and no body overflow is touched here (the add modal owns that
  // independently).
  useEffect(() => {
    if (!open || !rendered) return;
    const layer = layerRef.current;
    if (!layer) return;
    const raf = requestAnimationFrame(() => {
      const selected = selectedId
        ? layer.querySelector<HTMLElement>(`[data-grid-tile="${CSS.escape(selectedId)}"]`)
        : null;
      if (selected) selected.scrollIntoView({ block: "nearest" });
      const target =
        selected ?? layer.querySelector<HTMLElement>("[data-grid-tile]") ?? closeRef.current;
      target?.focus({ preventScroll: true });
    });
    const onKey = (event: KeyboardEvent) => {
      // A higher dialog owns every key while it is open, including the
      // focus trap; an active drag keeps its own Escape cancellation.
      if (escapeDisabledRef.current) return;
      if (event.key === "Escape") {
        // Only a subsequent Escape closes the grid after a drag consumed
        // the first one.
        if (dragActiveRef.current) return;
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusables = layer.querySelectorAll<HTMLElement>(
        "button, [href], input, textarea, select, [tabindex]:not([tabindex='-1'])",
      );
      if (focusables.length === 0) return;
      const first = focusables[0] as HTMLElement;
      const last = focusables[focusables.length - 1] as HTMLElement;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKey, true);
    };
    // selectedId is read once on entry; selection changes while open happen
    // through tile activation, which closes the layer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, rendered]);

  // After a completed delete, focus the next surviving tile (or the
  // previous one at the end); when the deck is empty, focus Add. A
  // cancelled or failed delete leaves the slide in place and the focus
  // untouched.
  useEffect(() => {
    const pending = pendingDeleteRef.current;
    if (!pending) return;
    if (slides.some((slide) => slide.id === pending.id)) return;
    pendingDeleteRef.current = null;
    if (slides.length === 0) {
      addTriggerRef.current?.focus();
      return;
    }
    const target = slides[Math.min(pending.index, slides.length - 1)];
    if (!target) return;
    layerRef.current
      ?.querySelector<HTMLElement>(`[data-grid-tile="${CSS.escape(target.id)}"]`)
      ?.focus();
  }, [slides, addTriggerRef]);

  if (!rendered) return null;

  return (
    <div
      ref={layerRef}
      id={GRID_OVERLAY_ID}
      data-grid-overlay
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${GRID_OVERLAY_ID}-title`}
      className="fixed inset-0 z-40 flex flex-col bg-canvas text-ink transition-[transform,opacity] duration-normal"
      style={{
        transform: shown ? "translateX(0)" : "translateX(-12px)",
        opacity: shown ? 1 : 0,
        pointerEvents: open ? "auto" : "none",
        transitionDuration: reducedMotion ? "0ms" : undefined,
      }}
      onTransitionEnd={(event) => {
        if (event.target === layerRef.current && !open) setRendered(false);
      }}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <h2 id={`${GRID_OVERLAY_ID}-title`} className="truncate text-lg font-bold text-ink">
            {t("editor.grid_view")}
          </h2>
          <p className="truncate text-sm text-ink-muted">
            {title} · {slides.length}
          </p>
        </div>
        <Button
          type="button"
          ref={addTriggerRef}
          onClick={onAdd}
          icon={
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="h-4 w-4" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          }
        >
          {t("editor.add_slide_button")}
        </Button>
        <button
          type="button"
          ref={closeRef}
          onClick={onClose}
          aria-label={t("editor.close_grid_view")}
          title={t("editor.close_grid_view")}
          className="flex h-11 w-11 items-center justify-center rounded-control border border-line-strong text-ink transition-colors duration-fast hover:bg-surface-muted"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="h-4 w-4" aria-hidden="true">
            <path d="M18 6L6 18" />
            <path d="M6 6l12 12" />
          </svg>
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="p-4 sm:p-6">
          {slides.length === 0 ? (
            <p className="text-sm text-ink-muted">{t("editor.no_slides")}</p>
          ) : (
            <DndKit
              sensors={sensors}
              onDragEnd={onDragEnd}
              onDragActiveChange={(active) => {
                dragActiveRef.current = active;
              }}
              overlay={(activeId) => {
                const slide = slides.find((x) => x.id === activeId);
                return <DragOverlayCard>{slide ? slideTypeName(slide.type) : ""}</DragOverlayCard>;
              }}
            >
              <SortableContext items={slides.map((s) => s.id)} strategy={rectSortingStrategy}>
                <ul
                  ref={measureRef}
                  className="grid gap-4"
                  style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
                >
                  {slides.map((slide, index) => (
                    <SortableGridTile
                      key={slide.id}
                      slide={slide}
                      index={index}
                      total={slides.length}
                      selected={selectedId === slide.id}
                      hasProblem={hasProblem(slide.id)}
                      onSelect={() => onSelect(slide.id)}
                      onMove={(toIndex) => onMove(slide.id, toIndex)}
                      onDelete={() => {
                        pendingDeleteRef.current = { id: slide.id, index };
                        onDelete(slide);
                      }}
                    />
                  ))}
                </ul>
              </SortableContext>
            </DndKit>
          )}
        </div>
      </div>
    </div>
  );
}
