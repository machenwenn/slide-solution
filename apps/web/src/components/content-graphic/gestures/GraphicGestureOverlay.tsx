"use client";

import React from "react";
import type { CSSProperties, KeyboardEvent, MouseEvent } from "react";
import { logicalRectToClient } from "./transformations";
import type {
  GestureCorner,
  GestureCommit,
  GestureItem,
  GestureRectangles,
  GestureViewport,
} from "./types";

export interface GraphicGestureLabels {
  readonly background: string;
  readonly element: (id: string) => string;
  readonly edit: (id: string) => string;
  readonly resizeHandle: (corner: GestureCorner) => string;
}

export interface GraphicGestureOverlayProps {
  readonly items: readonly GestureItem[];
  readonly selectedId: string | null;
  readonly disabled?: boolean;
  readonly editingId?: string | null;
  readonly viewport: GestureViewport;
  readonly labels: GraphicGestureLabels;
  readonly onSelect: (id: string | null) => void;
  readonly onPreview: (rectangles: GestureRectangles) => void;
  readonly onCommit: (commit: GestureCommit) => void;
  readonly onCancel: () => void;
  readonly onEditRequest: (id: string) => void;
}

const corners: readonly GestureCorner[] = ["nw", "ne", "sw", "se"];

const handlePositions: Record<GestureCorner, CSSProperties> = {
  nw: { left: -22, top: -22 },
  ne: { right: -22, top: -22 },
  sw: { left: -22, bottom: -22 },
  se: { right: -22, bottom: -22 },
};

export function GraphicGestureOverlay(props: GraphicGestureOverlayProps) {
  const {
    items,
    selectedId,
    disabled = false,
    editingId = null,
    viewport,
    labels,
    onSelect,
    onEditRequest,
  } = props;

  const select = (event: MouseEvent<HTMLDivElement>, id: string, editing: boolean) => {
    event.stopPropagation();
    if (!disabled && !editing) onSelect(id);
  };

  const keyDown = (event: KeyboardEvent<HTMLDivElement>, id: string, editing: boolean) => {
    if (disabled || editing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      onEditRequest(id);
    } else if (event.key === " ") {
      event.preventDefault();
      onSelect(id);
    }
  };

  return (
    <div
      role="group"
      aria-label={labels.background}
      style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
    >
      <div
        aria-hidden="true"
        data-gesture-background="true"
        onClick={(event) => {
          if (!disabled && !editingId && event.target === event.currentTarget) onSelect(null);
        }}
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: disabled || editingId ? "none" : "auto",
          touchAction: "pan-y",
        }}
      />
      {items.map((item) => {
        const rect = logicalRectToClient(viewport, item.rect);
        const selected = item.id === selectedId;
        const editing = item.id === editingId;
        const interactive = !disabled && !editing;
        return (
          <div
            key={item.id}
            role="button"
            tabIndex={interactive ? 0 : -1}
            aria-label={labels.element(item.id)}
            aria-description={labels.edit(item.id)}
            aria-pressed={selected}
            aria-disabled={!interactive}
            data-gesture-id={item.id}
            onClick={(event) => select(event, item.id, editing)}
            onDoubleClick={(event) => {
              event.stopPropagation();
              if (interactive) onEditRequest(item.id);
            }}
            onKeyDown={(event) => keyDown(event, item.id, editing)}
            className={`absolute box-border border ${
              selected ? "border-primary" : "border-transparent"
            } focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary`}
            style={{
              left: rect.x,
              top: rect.y,
              width: rect.width,
              height: rect.height,
              pointerEvents: interactive ? "auto" : "none",
              touchAction: "pan-y",
            }}
          >
            {selected && interactive && item.operations.resize
              ? corners.map((corner) => (
                  <span
                    key={corner}
                    aria-hidden="true"
                    data-resize-handle={corner}
                    data-gesture-owner={item.id}
                    className="absolute flex h-11 w-11 items-center justify-center"
                    style={handlePositions[corner]}
                  >
                    {React.createElement("span", {
                      className: "block h-3 w-3 border-2 border-primary bg-surface",
                    })}
                  </span>
                ))
              : null}
          </div>
        );
      })}
    </div>
  );
}
