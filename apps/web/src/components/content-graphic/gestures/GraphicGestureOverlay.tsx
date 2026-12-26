"use client";

import React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CSSProperties,
  KeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import {
  gestureHandleCenter,
  logicalRectToClient,
  moveGesture,
  moveItemsByLogicalDelta,
  rectanglesEqual,
  rectanglesFromItems,
  resizeGesture,
} from "./transformations";
import type {
  GestureHandle,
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
  readonly resizeHandle: (handle: GestureHandle) => string;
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
  readonly handle: GestureHandle | null;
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

const handles: readonly GestureHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const arrows = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
const handleCursors: Record<GestureHandle, CSSProperties["cursor"]> = {
  nw: "nwse-resize",
  n: "ns-resize",
  ne: "nesw-resize",
  e: "ew-resize",
  se: "nwse-resize",
  s: "ns-resize",
  sw: "nesw-resize",
  w: "ew-resize",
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
    handle: GestureHandle | null = null,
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
      handle,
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
          active.handle ?? "se",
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
            active.handle ?? "se",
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

  const resolveHandlePointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || editingId || pointerRef.current || event.button !== 0 || !event.isPrimary) return;
    if (!(event.target instanceof HTMLElement)) return;
    const element = event.target.closest<HTMLElement>("[data-resize-handle]");
    const ownerId = element?.dataset.gestureOwner;
    const handle = handles.find((candidate) => candidate === element?.dataset.resizeHandle);
    if (!element || !ownerId || !handle) return;
    const item = itemsRef.current.find((candidate) => candidate.id === ownerId);
    if (!item || item.id !== selectedId || !item.operations.resize) return;
    const rect = logicalRectToClient(viewport, preview?.[item.id] ?? item.rect);
    const rectangleCenter = {
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
    };
    const inMoveCore = item.operations.move &&
      Math.abs(event.clientX - rectangleCenter.x) <= rect.width / 4 &&
      Math.abs(event.clientY - rectangleCenter.y) <= rect.height / 4;
    if (inMoveCore) return;
    const selected = handles.map((candidate, index) => {
      const center = gestureHandleCenter(rect, candidate);
      return {
        handle: candidate,
        index,
        center,
        distance: Math.hypot(event.clientX - center.x, event.clientY - center.y),
      };
    }).filter((candidate) =>
      Math.abs(event.clientX - candidate.center.x) <= 22 &&
      Math.abs(event.clientY - candidate.center.y) <= 22
    ).sort((left, right) =>
      left.distance - right.distance ||
      Number(left.handle.length === 1) - Number(right.handle.length === 1) ||
      left.index - right.index
    );
    const choice = selected[0];
    if (!choice) return;
    event.preventDefault();
    event.stopPropagation();
    startPointer(event, item, "resize", choice.handle);
  };

  const plan = viewport.content;
  const selectedItem = items.find((item) => item.id === selectedId);
  const selectedRect = selectedItem
    ? logicalRectToClient(viewport, preview?.[selectedItem.id] ?? selectedItem.rect)
    : null;
  const selectedInteractive = selectedItem
    ? !disabled && selectedItem.id !== editingId && selectedItem.hitTest !== false
    : false;

  return (
    <div
      role="group"
      aria-label={labels.background}
      onPointerDownCapture={resolveHandlePointer}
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
        data-gesture-plan-layer
        style={{
          position: "absolute",
          left: plan.x,
          top: plan.y,
          width: plan.width,
          height: plan.height,
          overflow: "hidden",
          pointerEvents: "none",
        }}
      >
        <div style={{ position: "absolute", left: -plan.x, top: -plan.y, pointerEvents: "none" }}>
          <div
            aria-hidden="true"
            data-gesture-background="true"
            onClick={(event) => {
              if (!disabled && !editingId && event.target === event.currentTarget) onSelect(null);
            }}
            style={{
              position: "absolute",
              left: plan.x,
              top: plan.y,
              width: plan.width,
              height: plan.height,
              pointerEvents: disabled || editingId ? "none" : "auto",
              touchAction: "pan-y",
            }}
          />
          {items.filter((item) => item.id !== selectedId).map((item) => {
            const rect = logicalRectToClient(viewport, preview?.[item.id] ?? item.rect);
            const editing = item.id === editingId;
            const interactive = !disabled && !editing && item.hitTest !== false;
            return (
              <div
                key={item.id}
                role="button"
                tabIndex={interactive ? 0 : -1}
                aria-label={labels.element(item.id)}
                aria-description={labels.edit(item.id)}
                aria-pressed={false}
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
                className="absolute box-border border border-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                style={{
                  left: rect.x,
                  top: rect.y,
                  width: rect.width,
                  height: rect.height,
                  pointerEvents: interactive ? "auto" : "none",
                  touchAction: "none",
                  userSelect: "none",
                }}
              />
            );
          })}
        </div>
      </div>
      <div
        data-gesture-selection-layer
        style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      >
        {selectedItem && selectedRect ? (
          <div
            role="button"
            tabIndex={selectedInteractive ? 0 : -1}
            aria-label={labels.element(selectedItem.id)}
            aria-description={labels.edit(selectedItem.id)}
            aria-pressed={true}
            aria-disabled={!selectedInteractive}
            data-gesture-id={selectedItem.id}
            onFocus={() => { if (selectedInteractive) onSelect(selectedItem.id); }}
            onBlur={() => { if (keyboardRef.current?.targetId === selectedItem.id) cancelGestures(); }}
            onClick={(event) => {
              event.stopPropagation();
              if (selectedInteractive) onSelect(selectedItem.id);
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              if (selectedInteractive) onEditRequest(selectedItem.id);
            }}
            onKeyDown={(event) => keyDown(event, selectedItem)}
            onKeyUp={(event) => keyUp(event, selectedItem)}
            onPointerDown={(event) => startPointer(event, selectedItem, "move")}
            className="absolute box-border border border-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            style={{
              left: selectedRect.x,
              top: selectedRect.y,
              width: selectedRect.width,
              height: selectedRect.height,
              pointerEvents: selectedInteractive ? "auto" : "none",
              touchAction: "none",
              userSelect: "none",
            }}
          >
            {selectedInteractive && selectedItem.operations.resize
              ? handles.map((handle) => {
                  const center = gestureHandleCenter(selectedRect, handle);
                  return (
                    <span
                      key={handle}
                      aria-hidden="true"
                      title={labels.resizeHandle(handle)}
                      data-resize-handle={handle}
                      data-gesture-owner={selectedItem.id}
                      onClick={(event) => event.stopPropagation()}
                      className="absolute flex h-11 w-11 items-center justify-center"
                      style={{
                        left: center.x - selectedRect.x - 22,
                        top: center.y - selectedRect.y - 22,
                        cursor: handleCursors[handle],
                      }}
                    >
                      {React.createElement("span", {
                        className: "block box-border h-2.5 w-2.5 border-2 border-primary bg-surface",
                      })}
                    </span>
                  );
                })
              : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
