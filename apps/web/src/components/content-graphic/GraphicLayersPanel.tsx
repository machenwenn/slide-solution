"use client";

import React, { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { contentGraphic, t } from "@slide-solution/shared";
import { Button } from "@slide-solution/ui";
import { graphicRoleName } from "../../lib/graphic-editor-context";
import { graphicElementText } from "../../lib/graphic-editing";
import { rotatedRectBounds } from "./gestures/selection";

interface GraphicLayersPanelProps {
  readonly graphic: contentGraphic.GraphicContentV2;
  readonly selectedIds: readonly string[];
  readonly disabled: boolean;
  readonly scopeId: string;
  readonly onSelect: (id: string, options?: { readonly additive?: boolean }) => void;
  readonly onCommand: (command: contentGraphic.GraphicLayerCommand) => void;
  readonly onDrop: (ids: readonly string[], visualIndex: number) => void;
}

interface LayerDrag {
  readonly pointerId: number;
  readonly ids: readonly string[];
  readonly primaryId: string;
  readonly startX: number;
  readonly startY: number;
  readonly moved: boolean;
  readonly dropIndex: number | null;
}

const commands: readonly {
  readonly id: contentGraphic.GraphicLayerCommand;
  readonly labelKey: "editor.graphic_layer_front" | "editor.graphic_layer_back" |
    "editor.graphic_layer_forward" | "editor.graphic_layer_backward";
}[] = [
  { id: "front", labelKey: "editor.graphic_layer_front" },
  { id: "back", labelKey: "editor.graphic_layer_back" },
  { id: "forward", labelKey: "editor.graphic_layer_forward" },
  { id: "backward", labelKey: "editor.graphic_layer_backward" },
];

export function GraphicLayersPanel({
  graphic,
  selectedIds,
  disabled,
  scopeId,
  onSelect,
  onCommand,
  onDrop,
}: GraphicLayersPanelProps) {
  const rows = useMemo(() => contentGraphic.graphicPaintOrder(graphic).reverse(), [graphic]);
  const rowsRef = useRef(rows);
  const onDropRef = useRef(onDrop);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<LayerDrag | null>(null);
  const [drag, setDrag] = useState<LayerDrag | null>(null);
  const activePointerId = drag?.pointerId ?? null;
  const orderKey = graphic.elementOrder.join("\u0000");
  const visibleRows = drag?.moved
    ? rows.filter((id) => !drag.ids.includes(id))
    : rows;

  useEffect(() => {
    rowsRef.current = rows;
    onDropRef.current = onDrop;
  });

  const clearDrag = useCallback(() => {
    dragRef.current = null;
    setDrag(null);
  }, []);

  useEffect(() => {
    clearDrag();
  }, [scopeId, orderKey, clearDrag]);

  useEffect(() => {
    if (activePointerId === null) return;
    const pointerMove = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || current.pointerId !== event.pointerId) return;
      if (!current.moved && Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < 4) {
        return;
      }
      const moving = new Set(current.ids);
      const remaining = rowsRef.current.filter((id) => !moving.has(id));
      const remainingRows = Array.from(
        containerRef.current?.querySelectorAll<HTMLElement>("[data-graphic-layer-row]") ?? [],
      ).filter((row) => row.dataset.graphicLayerRow && !moving.has(row.dataset.graphicLayerRow));
      const nextIndex = remainingRows.findIndex((row) => {
        const rectangle = row.getBoundingClientRect();
        return event.clientY < rectangle.top + rectangle.height / 2;
      });
      const dropIndex = nextIndex < 0 ? remaining.length : nextIndex;
      const next = { ...current, moved: true, dropIndex };
      dragRef.current = next;
      setDrag(next);
      event.preventDefault();
    };
    const pointerUp = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || current.pointerId !== event.pointerId) return;
      clearDrag();
      if (!current.moved || current.dropIndex === null) return;
      onDropRef.current(current.ids, current.dropIndex);
      requestAnimationFrame(() => {
        containerRef.current?.querySelector<HTMLElement>(
          `[data-graphic-layer-drag-handle="${CSS.escape(current.primaryId)}"]`,
        )?.focus();
      });
    };
    const pointerCancel = (event: PointerEvent) => {
      if (dragRef.current?.pointerId === event.pointerId) clearDrag();
    };
    const keyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      clearDrag();
    };
    const blur = () => clearDrag();
    document.addEventListener("pointermove", pointerMove);
    document.addEventListener("pointerup", pointerUp);
    document.addEventListener("pointercancel", pointerCancel);
    document.addEventListener("keydown", keyDown);
    window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("pointermove", pointerMove);
      document.removeEventListener("pointerup", pointerUp);
      document.removeEventListener("pointercancel", pointerCancel);
      document.removeEventListener("keydown", keyDown);
      window.removeEventListener("blur", blur);
    };
  }, [activePointerId, clearDrag]);

  const startDrag = (event: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    if (disabled || dragRef.current || event.button !== 0 || !event.isPrimary) return;
    const ids = selectedIds.includes(id) ? selectedIds : [id];
    if (!selectedIds.includes(id)) onSelect(id);
    const next: LayerDrag = {
      pointerId: event.pointerId,
      ids,
      primaryId: id,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      dropIndex: null,
    };
    dragRef.current = next;
    setDrag(next);
    event.preventDefault();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    event.preventDefault();
    onCommand(event.key === "ArrowUp" ? "forward" : "backward");
  };

  const insertionLine = (index: number) => drag?.moved && drag.dropIndex === index ? (
    <div
      aria-hidden="true"
      data-graphic-layer-insertion={index}
      className="h-0.5 shrink-0 bg-primary"
    />
  ) : null;

  return (
    <section
      aria-label={t("editor.graphic_layers")}
      data-graphic-layers-panel
      className="flex flex-col gap-3 border-t border-line pt-3"
    >
      <div role="toolbar" aria-label={t("editor.graphic_layers")} className="flex flex-wrap gap-2">
        {commands.map((command) => (
          <Button
            key={command.id}
            type="button"
            variant="outline"
            size="sm"
            data-graphic-layer-command={command.id}
            disabled={disabled || !contentGraphic.canReorderGraphicElements(graphic, selectedIds, command.id)}
            onClick={() => onCommand(command.id)}
          >
            {t(command.labelKey)}
          </Button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p role="note" className="text-sm text-ink-muted">{t("editor.graphic_layer_empty_list")}</p>
      ) : (
        <div
          ref={containerRef}
          role="list"
          aria-label={t("editor.graphic_layer_list")}
          data-graphic-layer-list
          data-graphic-layer-dragging={drag?.moved ? "true" : undefined}
          data-graphic-layer-drop-index={drag?.dropIndex ?? undefined}
          className="flex flex-col gap-1"
        >
          {visibleRows.map((id, index) => {
            const element = graphic.elements[id];
            if (!element) return null;
            const selected = selectedIds.includes(id);
            const text = element.kind === "text" ? graphicElementText(element).replace(/\s+/g, " ").trim() : element.alt.trim();
            const label = text || t("editor.graphic_layer_fallback", { index: rows.indexOf(id) + 1 });
            const empty = element.kind === "text"
              ? graphicElementText(element).trim().length === 0
              : element.assetId === null;
            const bounds = rotatedRectBounds(element.rect, "rotation" in element ? element.rotation : 0);
            const offPlan = bounds.x < 0 || bounds.y < 0 ||
              bounds.x + bounds.width > contentGraphic.GRAPHIC_SURFACE_WIDTH ||
              bounds.y + bounds.height > contentGraphic.GRAPHIC_SURFACE_HEIGHT;
            const flags = [
              empty ? t("editor.graphic_layer_empty") : null,
              offPlan ? t("editor.graphic_layer_offplan") : null,
            ].filter((flag): flag is string => flag !== null).join(" · ");
            return (
              <Fragment key={id}>
                {insertionLine(index)}
                <div
                  role="listitem"
                  data-graphic-layer-row={id}
                  data-selected={selected ? "true" : "false"}
                  className={`flex min-h-11 items-center gap-1 rounded-control border px-1 ${selected ? "border-primary bg-primary-soft" : "border-line"}`}
                >
                  <button
                    type="button"
                    aria-label={t("editor.graphic_layer_drag_handle", { element: label })}
                    data-graphic-layer-drag-handle={id}
                    disabled={disabled}
                    onPointerDown={(event) => startDrag(event, id)}
                    onPointerUp={(event) => {
                      if (!dragRef.current?.moved && dragRef.current?.pointerId === event.pointerId) {
                        clearDrag();
                      }
                    }}
                    onPointerCancel={(event) => {
                      if (dragRef.current?.pointerId === event.pointerId) clearDrag();
                    }}
                    onKeyDown={handleKeyDown}
                    className="flex h-11 w-11 shrink-0 cursor-grab items-center justify-center text-lg text-ink-muted touch-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary active:cursor-grabbing"
                  >
                    <span aria-hidden="true">⋮⋮</span>
                  </button>
                  <span
                    aria-hidden="true"
                    data-graphic-layer-kind={element.kind}
                    className={`h-3 w-3 shrink-0 border-primary bg-primary ${element.kind === "image" ? "rounded-full" : "rounded-sm border"}`}
                  />
                  <button
                    type="button"
                    data-graphic-layer-select={id}
                    aria-pressed={selected}
                    onClick={(event) => onSelect(id, { additive: event.shiftKey })}
                    className="flex min-h-11 min-w-0 flex-1 flex-col justify-center px-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <span className="max-w-full truncate text-sm text-ink">{label}</span>
                    <span className="text-xs text-ink-muted">
                      {graphicRoleName(element.role)}{flags ? ` · ${flags}` : ""}
                    </span>
                  </button>
                </div>
              </Fragment>
            );
          })}
          {insertionLine(visibleRows.length)}
        </div>
      )}
    </section>
  );
}
