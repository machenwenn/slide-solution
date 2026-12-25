"use client";

import React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CSSProperties,
  KeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import {
  logicalRectToClient,
  moveGesture,
  moveItemsByLogicalDelta,
  rectanglesEqual,
  rectanglesFromItems,
  resizeGesture,
} from "./transformations";
import type {
  GestureCorner,
  GestureCommit,
  GestureItem,
  GesturePoint,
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
  readonly scopeId?: string;
  readonly lockRatio?: boolean;
  readonly onSelect: (id: string | null) => void;
  readonly onPreview: (rectangles: GestureRectangles) => void;
  readonly onCommit: (commit: GestureCommit) => void;
  readonly onCancel: () => void;
  readonly onEditRequest: (id: string) => void;
}

interface PointerGesture {
  readonly pointerId: number;
  readonly kind: "move" | "resize";
  readonly targetId: string;
  readonly corner: GestureCorner | null;
  readonly startClient: GesturePoint;
  readonly startItems: readonly GestureItem[];
  readonly before: GestureRectangles;
  readonly captureElement: HTMLElement;
  latest: GestureRectangles;
  moved: boolean;
}

interface KeyboardGesture {
  readonly targetId: string;
  readonly startItems: readonly GestureItem[];
  readonly before: GestureRectangles;
  readonly pressed: Set<string>;
  delta: GesturePoint;
  latest: GestureRectangles;
}

const corners: readonly GestureCorner[] = ["nw", "ne", "sw", "se"];
const arrows = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
const handlePositions: Record<GestureCorner, CSSProperties> = {
  nw: { left: -22, top: -22 },
  ne: { right: -22, top: -22 },
  sw: { left: -22, bottom: -22 },
  se: { right: -22, bottom: -22 },
};

function typingTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

export function GraphicGestureOverlay(props: GraphicGestureOverlayProps) {
  const {
    items,
    selectedId,
    disabled = false,
    editingId = null,
    viewport,
    labels,
    scopeId,
    lockRatio = false,
    onSelect,
    onEditRequest,
  } = props;
  const pointerRef = useRef<PointerGesture | null>(null);
  const keyboardRef = useRef<KeyboardGesture | null>(null);
  const frameRef = useRef<number | null>(null);
  const previewRef = useRef<GestureRectangles | null>(null);
  const suppressClickRef = useRef(false);
  const itemsRef = useRef(items);
  const callbacksRef = useRef(props);
  const previousScopeRef = useRef(scopeId);
  const viewportKey = JSON.stringify(viewport);
  const previousViewportRef = useRef(viewportKey);
  const [preview, setPreview] = useState<GestureRectangles | null>(null);

  useEffect(() => {
    itemsRef.current = items;
    callbacksRef.current = props;
  });

  const cancelFrame = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
  }, []);

  const resetPreview = useCallback(() => {
    cancelFrame();
    previewRef.current = null;
    setPreview(null);
  }, [cancelFrame]);

  const publishPreview = useCallback((rectangles: GestureRectangles) => {
    previewRef.current = rectangles;
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const latest = previewRef.current;
      if (!latest) return;
      setPreview(latest);
      callbacksRef.current.onPreview(latest);
    });
  }, []);

  const cancelGestures = useCallback((notify = true) => {
    const pointer = pointerRef.current;
    const keyboard = keyboardRef.current;
    if (!pointer && !keyboard) return;
    pointerRef.current = null;
    keyboardRef.current = null;
    const before = pointer?.before ?? keyboard?.before;
    if (before && (pointer?.moved || keyboard) && previewRef.current) {
      callbacksRef.current.onPreview(before);
    }
    resetPreview();
    if (pointer?.captureElement.hasPointerCapture(pointer.pointerId)) {
      pointer.captureElement.releasePointerCapture(pointer.pointerId);
    }
    if (notify) callbacksRef.current.onCancel();
  }, [resetPreview]);

  useEffect(() => {
    if (previousScopeRef.current !== scopeId) {
      previousScopeRef.current = scopeId;
      cancelGestures();
    }
  }, [scopeId, cancelGestures]);

  useEffect(() => {
    if (previousViewportRef.current !== viewportKey) {
      previousViewportRef.current = viewportKey;
      cancelGestures(false);
    }
  }, [viewportKey, cancelGestures]);

  useEffect(() => {
    if (disabled || editingId) cancelGestures();
  }, [disabled, editingId, cancelGestures]);

  useEffect(() => {
    const keydown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || typingTarget(event.target)) return;
      cancelGestures();
    };
    const blur = () => cancelGestures();
    document.addEventListener("keydown", keydown);
    window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("keydown", keydown);
      window.removeEventListener("blur", blur);
      cancelFrame();
      pointerRef.current = null;
      keyboardRef.current = null;
    };
  }, [cancelGestures, cancelFrame]);

  const startPointer = (
    event: ReactPointerEvent<HTMLElement>,
    item: GestureItem,
    kind: "move" | "resize",
    corner: GestureCorner | null = null,
  ) => {
    if (disabled || editingId || pointerRef.current || event.button !== 0 || !event.isPrimary) return;
    if (kind === "move" && !item.operations.move) return;
    if (kind === "resize" && !item.operations.resize) return;
    cancelGestures(false);
    const startItems = itemsRef.current;
    const before = rectanglesFromItems(startItems);
    const captureElement = event.currentTarget;
    try {
      captureElement.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    pointerRef.current = {
      pointerId: event.pointerId,
      kind,
      targetId: item.id,
      corner,
      startClient: { x: event.clientX, y: event.clientY },
      startItems,
      before,
      captureElement,
      latest: before,
      moved: false,
    };
    callbacksRef.current.onSelect(item.id);
  };

  const movePointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = pointerRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const current = { x: event.clientX, y: event.clientY };
    const distance = Math.hypot(
      current.x - active.startClient.x,
      current.y - active.startClient.y,
    );
    if (!active.moved && distance < 4) return;
    const latest = active.kind === "move"
      ? moveGesture(
          active.startItems,
          active.targetId,
          active.startClient,
          current,
          viewport,
        )
      : resizeGesture(
          active.startItems,
          active.targetId,
          active.corner ?? "se",
          active.startClient,
          current,
          viewport,
          lockRatio,
        );
    pointerRef.current = { ...active, latest, moved: true };
    publishPreview(latest);
    event.preventDefault();
  };

  const endPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = pointerRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const current = { x: event.clientX, y: event.clientY };
    const latest = active.moved
      ? active.kind === "move"
        ? moveGesture(active.startItems, active.targetId, active.startClient, current, viewport)
        : resizeGesture(
            active.startItems,
            active.targetId,
            active.corner ?? "se",
            active.startClient,
            current,
            viewport,
            lockRatio,
          )
      : active.latest;
    pointerRef.current = null;
    const hadPreview = previewRef.current !== null;
    resetPreview();
    if (active.captureElement.hasPointerCapture(event.pointerId)) {
      active.captureElement.releasePointerCapture(event.pointerId);
    }
    if (!active.moved) return;
    suppressClickRef.current = true;
    if (!rectanglesEqual(active.before, latest)) {
      callbacksRef.current.onCommit({
        before: active.before,
        after: latest,
        kind: active.kind,
      });
    } else if (hadPreview) {
      callbacksRef.current.onPreview(active.before);
    }
  };

  const keyDown = (event: KeyboardEvent<HTMLDivElement>, item: GestureItem) => {
    if (disabled || editingId || event.nativeEvent.isComposing || typingTarget(event.target)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      onEditRequest(item.id);
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      onSelect(item.id);
      return;
    }
    if (!arrows.has(event.key) || selectedId !== item.id || !item.operations.move || pointerRef.current) {
      return;
    }
    event.preventDefault();
    const current = keyboardRef.current;
    const startItems = current?.targetId === item.id ? current.startItems : itemsRef.current;
    const before = current?.targetId === item.id ? current.before : rectanglesFromItems(startItems);
    const previousDelta = current?.targetId === item.id ? current.delta : { x: 0, y: 0 };
    const step = event.shiftKey ? 10 : 1;
    const delta = { ...previousDelta };
    if (event.key === "ArrowLeft") delta.x -= step;
    if (event.key === "ArrowRight") delta.x += step;
    if (event.key === "ArrowUp") delta.y -= step;
    if (event.key === "ArrowDown") delta.y += step;
    const pressed = new Set(current?.targetId === item.id ? current.pressed : []);
    pressed.add(event.key);
    const latest = moveItemsByLogicalDelta(startItems, item.id, delta);
    keyboardRef.current = { targetId: item.id, startItems, before, pressed, delta, latest };
    previewRef.current = latest;
    setPreview(latest);
    callbacksRef.current.onPreview(latest);
  };

  const keyUp = (event: KeyboardEvent<HTMLDivElement>, item: GestureItem) => {
    const active = keyboardRef.current;
    if (!active || active.targetId !== item.id || !active.pressed.has(event.key)) return;
    const pressed = new Set(active.pressed);
    pressed.delete(event.key);
    if (pressed.size > 0) {
      keyboardRef.current = { ...active, pressed };
      return;
    }
    keyboardRef.current = null;
    const hadPreview = previewRef.current !== null;
    resetPreview();
    if (!rectanglesEqual(active.before, active.latest)) {
      callbacksRef.current.onCommit({ before: active.before, after: active.latest, kind: "move" });
    } else if (hadPreview) {
      callbacksRef.current.onPreview(active.before);
    }
  };

  return (
    <div
      role="group"
      aria-label={labels.background}
      onPointerMove={movePointer}
      onPointerUp={endPointer}
      onPointerCancel={(event) => {
        if (pointerRef.current?.pointerId === event.pointerId) cancelGestures();
      }}
      onClickCapture={(event) => {
        if (!suppressClickRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        suppressClickRef.current = false;
      }}
      onLostPointerCapture={(event) => {
        if (pointerRef.current?.pointerId === event.pointerId) cancelGestures();
      }}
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
        const rect = logicalRectToClient(viewport, preview?.[item.id] ?? item.rect);
        const selected = item.id === selectedId;
        const editing = item.id === editingId;
        const interactive = !disabled && !editing && item.hitTest !== false;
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
            onFocus={() => { if (interactive) onSelect(item.id); }}
            onBlur={() => { if (keyboardRef.current?.targetId === item.id) cancelGestures(); }}
            onClick={(event) => {
              event.stopPropagation();
              if (interactive) onSelect(item.id);
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              if (interactive) onEditRequest(item.id);
            }}
            onKeyDown={(event) => keyDown(event, item)}
            onKeyUp={(event) => keyUp(event, item)}
            onPointerDown={(event) => startPointer(event, item, "move")}
            className={`absolute box-border border ${
              selected ? "border-primary" : "border-transparent"
            } focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary`}
            style={{
              left: rect.x,
              top: rect.y,
              width: rect.width,
              height: rect.height,
              pointerEvents: interactive ? "auto" : "none",
              touchAction: "none",
              userSelect: "none",
            }}
          >
            {selected && interactive && item.operations.resize
              ? corners.map((corner) => (
                  <span
                    key={corner}
                    aria-hidden="true"
                    data-resize-handle={corner}
                    data-gesture-owner={item.id}
                    onPointerDown={(event) => startPointer(event, item, "resize", corner)}
                    onClick={(event) => event.stopPropagation()}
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
