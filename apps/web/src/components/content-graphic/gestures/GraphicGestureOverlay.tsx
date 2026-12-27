"use client";

import React from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { graphicModalInputTarget, graphicTextEntryTarget } from "../../../lib/graphic-keyboard";
import {
  clientToLogicalPoint,
  gestureHandleCenter,
  logicalRectToClient,
  moveGestureForSelection,
  moveItemsByLogicalDeltaForSelection,
  rectanglesEqual,
  rectanglesFromItems,
  resizeGesture,
} from "./transformations";
import {
  gestureItemsInSelection,
  mergeMarqueeSelection,
  normalizeSelectionRect,
  rotateGesturePoint,
  rotatedRectBounds,
} from "./selection";
import type {
  GestureHandle,
  GestureCommit,
  GestureItem,
  GesturePoint,
  GestureRect,
  GestureRectangles,
  GestureViewport,
} from "./types";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface GraphicGestureLabels {
  readonly background: string;
  readonly element: (id: string) => string;
  readonly edit: (id: string) => string;
  readonly resizeHandle: (handle: GestureHandle) => string;
}

export interface GestureSelectOptions {
  readonly additive?: boolean;
}

export interface GraphicGestureOverlayProps {
  readonly items: readonly GestureItem[];
  readonly selectedId?: string | null;
  readonly selectedIds?: readonly string[];
  readonly primaryId?: string | null;
  readonly disabled?: boolean;
  readonly editingId?: string | null;
  readonly viewport: GestureViewport;
  readonly labels: GraphicGestureLabels;
  readonly scopeId?: string;
  readonly lockRatio?: boolean;
  readonly onSelect: (id: string | null, options?: GestureSelectOptions) => void;
  readonly onSelectMany?: (ids: readonly string[], primaryId: string | null) => void;
  readonly onPreview: (rectangles: GestureRectangles) => void;
  readonly onCommit: (commit: GestureCommit) => void;
  readonly onCancel: () => void;
  readonly onEditRequest: (id: string) => void;
  readonly onEscape?: () => void;
}

interface PointerGesture {
  readonly pointerId: number;
  readonly kind: "move" | "resize";
  readonly targetId: string;
  readonly targetIds: readonly string[];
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
  readonly targetIds: readonly string[];
  readonly startItems: readonly GestureItem[];
  readonly before: GestureRectangles;
  readonly pressed: Set<string>;
  delta: GesturePoint;
  latest: GestureRectangles;
}

interface MarqueeGesture {
  readonly pointerId: number;
  readonly startClient: GesturePoint;
  readonly startItems: readonly GestureItem[];
  readonly startSelectedIds: readonly string[];
  readonly startPrimaryId: string | null;
  readonly additive: boolean;
  readonly captureElement: HTMLElement;
  moved: boolean;
}

interface MarqueePreview {
  readonly client: GestureRect;
  readonly memberIds: readonly string[];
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

function planClip(rect: GestureRect, plan: GestureRect): string {
  const top = Math.max(0, plan.y - rect.y);
  const right = Math.max(0, rect.x + rect.width - plan.x - plan.width);
  const bottom = Math.max(0, rect.y + rect.height - plan.y - plan.height);
  const left = Math.max(0, plan.x - rect.x);
  return `inset(${top}px ${right}px ${bottom}px ${left}px)`;
}

function collectiveBounds(rectangles: readonly GestureRect[]): GestureRect | null {
  if (rectangles.length === 0) return null;
  const left = Math.min(...rectangles.map((rect) => rect.x));
  const top = Math.min(...rectangles.map((rect) => rect.y));
  const right = Math.max(...rectangles.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...rectangles.map((rect) => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function GraphicGestureOverlay(props: GraphicGestureOverlayProps) {
  const { items, disabled = false, editingId = null, viewport, labels, scopeId, lockRatio = false } = props;
  const selectedIds = props.selectedIds ?? (props.selectedId ? [props.selectedId] : []);
  const primaryId = props.primaryId !== undefined
    ? props.primaryId
    : props.selectedId !== undefined
      ? props.selectedId
      : selectedIds[selectedIds.length - 1] ?? null;
  const pointerRef = useRef<PointerGesture | null>(null);
  const keyboardRef = useRef<KeyboardGesture | null>(null);
  const marqueeRef = useRef<MarqueeGesture | null>(null);
  const frameRef = useRef<number | null>(null);
  const previewRef = useRef<GestureRectangles | null>(null);
  const suppressClickRef = useRef(false);
  const pointerDownRef = useRef(false);
  const itemsRef = useRef(items);
  const callbacksRef = useRef(props);
  const selectionRef = useRef({ selectedIds, primaryId });
  const previousScopeRef = useRef(scopeId);
  const viewportKey = JSON.stringify(viewport);
  const previousViewportRef = useRef(viewportKey);
  const [preview, setPreview] = useState<GestureRectangles | null>(null);
  const [marquee, setMarquee] = useState<MarqueePreview | null>(null);

  useIsomorphicLayoutEffect(() => {
    itemsRef.current = items;
    callbacksRef.current = props;
    selectionRef.current = { selectedIds, primaryId };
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

  const cancelGestures = useCallback((notify = true): boolean => {
    const pointer = pointerRef.current;
    const keyboard = keyboardRef.current;
    const marqueeGesture = marqueeRef.current;
    if (!pointer && !keyboard && !marqueeGesture) return false;
    pointerRef.current = null;
    keyboardRef.current = null;
    marqueeRef.current = null;
    pointerDownRef.current = false;
    setMarquee(null);
    const before = pointer?.before ?? keyboard?.before;
    if (before && (pointer?.moved || keyboard) && previewRef.current) {
      callbacksRef.current.onPreview(before);
    }
    resetPreview();
    if (pointer?.captureElement.hasPointerCapture(pointer.pointerId)) {
      pointer.captureElement.releasePointerCapture(pointer.pointerId);
    }
    if (marqueeGesture?.captureElement.hasPointerCapture(marqueeGesture.pointerId)) {
      marqueeGesture.captureElement.releasePointerCapture(marqueeGesture.pointerId);
    }
    if (notify) callbacksRef.current.onCancel();
    return true;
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
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      if (graphicModalInputTarget(event.target)) return;
      if (cancelGestures()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const currentEditingId = callbacksRef.current.editingId ?? null;
      const editingTarget = currentEditingId !== null && event.target instanceof Element
        ? event.target.closest(`[data-graphic-text-input="${CSS.escape(currentEditingId)}"]`)
        : null;
      if (graphicTextEntryTarget(event.target) && !editingTarget) return;
      if (!callbacksRef.current.onEscape) return;
      event.preventDefault();
      event.stopPropagation();
      callbacksRef.current.onEscape();
      if (currentEditingId !== null && editingTarget) {
        requestAnimationFrame(() => {
          document.querySelector<HTMLElement>(`[data-gesture-id="${CSS.escape(currentEditingId)}"]`)?.focus();
        });
      }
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
      marqueeRef.current = null;
    };
  }, [cancelGestures, cancelFrame]);

  const startPointer = (
    event: ReactPointerEvent<HTMLElement>,
    item: GestureItem,
    kind: "move" | "resize",
    handle: GestureHandle | null = null,
  ) => {
    if (disabled || editingId === item.id || pointerRef.current || marqueeRef.current ||
      event.button !== 0 || !event.isPrimary || event.shiftKey) return;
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
    const wasSelected = selectionRef.current.selectedIds.includes(item.id);
    const targetIds = wasSelected ? selectionRef.current.selectedIds : [item.id];
    pointerRef.current = {
      pointerId: event.pointerId,
      kind,
      targetId: item.id,
      targetIds,
      handle,
      startClient: { x: event.clientX, y: event.clientY },
      startItems,
      before,
      captureElement,
      latest: before,
      moved: false,
    };
    if (!wasSelected) callbacksRef.current.onSelect(item.id);
  };

  const startMarquee = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || pointerRef.current || marqueeRef.current || event.pointerType !== "mouse" ||
      event.button !== 0 || !event.isPrimary || event.target !== event.currentTarget) return;
    cancelGestures(false);
    const captureElement = event.currentTarget;
    try {
      captureElement.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    marqueeRef.current = {
      pointerId: event.pointerId,
      startClient: { x: event.clientX, y: event.clientY },
      startItems: itemsRef.current,
      startSelectedIds: selectionRef.current.selectedIds,
      startPrimaryId: selectionRef.current.primaryId,
      additive: event.shiftKey,
      captureElement,
      moved: false,
    };
  };

  const marqueePreview = (active: MarqueeGesture, currentClient: GesturePoint): MarqueePreview => {
    const start = clientToLogicalPoint(viewport, active.startClient);
    const current = clientToLogicalPoint(viewport, currentClient);
    const logical = normalizeSelectionRect(start, current);
    return {
      client: normalizeSelectionRect(active.startClient, currentClient),
      memberIds: gestureItemsInSelection(active.startItems, logical),
    };
  };

  const movePointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const marqueeGesture = marqueeRef.current;
    if (marqueeGesture?.pointerId === event.pointerId) {
      const current = { x: event.clientX, y: event.clientY };
      if (Math.hypot(current.x - marqueeGesture.startClient.x, current.y - marqueeGesture.startClient.y) < 4) return;
      marqueeRef.current = { ...marqueeGesture, moved: true };
      setMarquee(marqueePreview(marqueeGesture, current));
      event.preventDefault();
      return;
    }
    const active = pointerRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const current = { x: event.clientX, y: event.clientY };
    const distance = Math.hypot(current.x - active.startClient.x, current.y - active.startClient.y);
    if (!active.moved && distance < 4) return;
    const latest = active.kind === "move"
      ? moveGestureForSelection(active.startItems, active.targetIds, active.startClient, current, viewport)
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

  const endMarquee = (event: ReactPointerEvent<HTMLDivElement>): boolean => {
    const active = marqueeRef.current;
    if (!active || active.pointerId !== event.pointerId) return false;
    const current = { x: event.clientX, y: event.clientY };
    const latest = active.moved ? marqueePreview(active, current) : null;
    marqueeRef.current = null;
    setMarquee(null);
    if (active.captureElement.hasPointerCapture(event.pointerId)) {
      active.captureElement.releasePointerCapture(event.pointerId);
    }
    if (!active.moved || !latest) return true;
    suppressClickRef.current = true;
    const selection = mergeMarqueeSelection(
      active.startSelectedIds,
      active.startPrimaryId,
      latest.memberIds,
      active.additive,
    );
    const selectMany = callbacksRef.current.onSelectMany;
    if (selectMany) selectMany(selection.ids, selection.primaryId);
    else callbacksRef.current.onSelect(selection.primaryId);
    return true;
  };

  const endPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointerDownRef.current = false;
    if (endMarquee(event)) return;
    const active = pointerRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const current = { x: event.clientX, y: event.clientY };
    const latest = active.moved
      ? active.kind === "move"
        ? moveGestureForSelection(active.startItems, active.targetIds, active.startClient, current, viewport)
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
      callbacksRef.current.onCommit({ before: active.before, after: latest, kind: active.kind });
    } else if (hadPreview) {
      callbacksRef.current.onPreview(active.before);
    }
  };

  const keyDown = (event: KeyboardEvent<HTMLDivElement>, item: GestureItem) => {
    if (disabled || editingId === item.id || event.nativeEvent.isComposing || graphicTextEntryTarget(event.target)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      callbacksRef.current.onEditRequest(item.id);
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      callbacksRef.current.onSelect(item.id, { additive: event.shiftKey });
      return;
    }
    const selected = selectionRef.current.selectedIds;
    if (!arrows.has(event.key) || !selected.includes(item.id) || !item.operations.move || pointerRef.current) return;
    event.preventDefault();
    const current = keyboardRef.current;
    const sameGesture = current?.targetId === item.id;
    const startItems = sameGesture ? current.startItems : itemsRef.current;
    const before = sameGesture ? current.before : rectanglesFromItems(startItems);
    const targetIds = sameGesture ? current.targetIds : selected;
    const previousDelta = sameGesture ? current.delta : { x: 0, y: 0 };
    const step = event.shiftKey ? 10 : 1;
    const delta = { ...previousDelta };
    if (event.key === "ArrowLeft") delta.x -= step;
    if (event.key === "ArrowRight") delta.x += step;
    if (event.key === "ArrowUp") delta.y -= step;
    if (event.key === "ArrowDown") delta.y += step;
    const pressed = new Set(sameGesture ? current.pressed : []);
    pressed.add(event.key);
    const latest = moveItemsByLogicalDeltaForSelection(startItems, targetIds, delta);
    keyboardRef.current = { targetId: item.id, targetIds, startItems, before, pressed, delta, latest };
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

  const inMoveCore = (item: GestureItem, point: GesturePoint): boolean => {
    if (!item.operations.move) return false;
    const rect = logicalRectToClient(viewport, preview?.[item.id] ?? item.rect);
    const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    const local = rotateGesturePoint(point, center, -(item.rotation ?? 0));
    return local.x >= rect.x + rect.width / 4 && local.x <= rect.x + rect.width * 3 / 4 &&
      local.y >= rect.y + rect.height / 4 && local.y <= rect.y + rect.height * 3 / 4;
  };

  const resolveHandlePointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || pointerRef.current || marqueeRef.current || event.button !== 0 || !event.isPrimary) return;
    if (!(event.target instanceof HTMLElement)) return;
    const element = event.target.closest<HTMLElement>("[data-resize-handle]");
    const ownerId = element?.dataset.gestureOwner;
    const handle = handles.find((candidate) => candidate === element?.dataset.resizeHandle);
    if (!element || !ownerId || !handle || selectedIds.length !== 1 || ownerId !== primaryId) return;
    const item = itemsRef.current.find((candidate) => candidate.id === ownerId);
    if (!item || editingId === item.id || !item.operations.resize) return;
    const rect = logicalRectToClient(viewport, preview?.[item.id] ?? item.rect);
    const rotation = item.rotation ?? 0;
    const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    if (inMoveCore(item, { x: event.clientX, y: event.clientY })) return;
    const selected = handles.map((candidate, index) => {
      const handleCenter = rotateGesturePoint(gestureHandleCenter(rect, candidate), center, rotation);
      return {
        handle: candidate,
        index,
        center: handleCenter,
        distance: Math.hypot(event.clientX - handleCenter.x, event.clientY - handleCenter.y),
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
  const geometry = items.map((item) => {
    const rect = logicalRectToClient(viewport, preview?.[item.id] ?? item.rect);
    const rotation = item.rotation ?? 0;
    return { item, rect, rotation, bounds: rotatedRectBounds(rect, rotation) };
  });
  const primaryGeometry = geometry.find(({ item }) => item.id === primaryId && selectedIds.length === 1);
  const primaryInteractive = primaryGeometry
    ? !disabled && primaryGeometry.item.id !== editingId && primaryGeometry.item.hitTest !== false
    : false;
  const selectedBounds = collectiveBounds(geometry.flatMap(({ item, bounds }) =>
    selectedIds.length > 1 && selectedIds.includes(item.id) ? [bounds] : [],
  ));

  const renderItem = ({ item, rect, rotation, bounds }: typeof geometry[number]) => {
    const selected = selectedIds.includes(item.id);
    const marqueeMember = marquee?.memberIds.includes(item.id) ?? false;
    const interactive = !disabled && item.id !== editingId && item.hitTest !== false;
    return (
      <div
        key={item.id}
        style={{
          position: "absolute",
          left: bounds.x,
          top: bounds.y,
          width: bounds.width,
          height: bounds.height,
          pointerEvents: "none",
          clipPath: selected ? undefined : planClip(bounds, plan),
        }}
      >
        <div
          role="button"
          tabIndex={interactive ? 0 : -1}
          aria-label={labels.element(item.id)}
          aria-description={labels.edit(item.id)}
          aria-pressed={selected}
          aria-disabled={!interactive}
          data-gesture-id={item.id}
          data-gesture-primary={item.id === primaryId && selected ? "true" : undefined}
          data-gesture-marquee-member={marqueeMember ? "true" : undefined}
          onFocus={() => {
            if (interactive && !pointerDownRef.current && !pointerRef.current && !marqueeRef.current) {
              callbacksRef.current.onSelect(item.id);
            }
          }}
          onBlur={() => { if (keyboardRef.current?.targetId === item.id) cancelGestures(); }}
          onClick={(event) => {
            event.stopPropagation();
            if (interactive) callbacksRef.current.onSelect(item.id, { additive: event.shiftKey });
          }}
          onDoubleClick={(event) => {
            event.stopPropagation();
            if (interactive) callbacksRef.current.onEditRequest(item.id);
          }}
          onKeyDown={(event) => keyDown(event, item)}
          onKeyUp={(event) => keyUp(event, item)}
          onPointerDown={(event) => startPointer(event, item, "move")}
          className={`absolute box-border ${selected || marqueeMember ? "border border-primary" : "border border-transparent"} focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary`}
          style={{
            left: rect.x - bounds.x,
            top: rect.y - bounds.y,
            width: rect.width,
            height: rect.height,
            transform: rotation ? `rotate(${rotation}deg)` : undefined,
            transformOrigin: "center",
            pointerEvents: interactive ? "auto" : "none",
            touchAction: "none",
            userSelect: "none",
          }}
        />
      </div>
    );
  };

  return (
    <div
      role="group"
      aria-label={labels.background}
      onPointerDownCapture={(event) => {
        pointerDownRef.current = true;
        resolveHandlePointer(event);
      }}
      onPointerMove={movePointer}
      onPointerUp={endPointer}
      onPointerCancel={(event) => {
        if (pointerRef.current?.pointerId === event.pointerId || marqueeRef.current?.pointerId === event.pointerId) {
          cancelGestures();
        }
      }}
      onClickCapture={(event) => {
        pointerDownRef.current = false;
        if (!suppressClickRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        suppressClickRef.current = false;
      }}
      onLostPointerCapture={(event) => {
        if (pointerRef.current?.pointerId === event.pointerId || marqueeRef.current?.pointerId === event.pointerId) {
          cancelGestures();
        }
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
        <div
          aria-hidden="true"
          data-gesture-background="true"
          onPointerDown={startMarquee}
          onClick={(event) => {
            if (!disabled && event.target === event.currentTarget) callbacksRef.current.onSelect(null);
          }}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: plan.width,
            height: plan.height,
            pointerEvents: disabled ? "none" : "auto",
            touchAction: "pan-y",
          }}
        />
      </div>
      <div data-gesture-selection-layer style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
        {geometry.map(renderItem)}
        {marquee ? (
          <div
            data-gesture-marquee
            className="absolute border border-primary bg-primary/10"
            style={{
              left: marquee.client.x,
              top: marquee.client.y,
              width: marquee.client.width,
              height: marquee.client.height,
              pointerEvents: "none",
            }}
          />
        ) : null}
        {selectedBounds ? (
          <div
            data-gesture-collective-bounds
            className="absolute border border-dashed border-primary"
            style={{
              left: selectedBounds.x,
              top: selectedBounds.y,
              width: selectedBounds.width,
              height: selectedBounds.height,
              pointerEvents: "none",
            }}
          />
        ) : null}
        {primaryGeometry && primaryInteractive && primaryGeometry.item.operations.resize
          ? handles.map((handle) => {
              const { item, rect, rotation } = primaryGeometry;
              const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
              const handleCenter = rotateGesturePoint(gestureHandleCenter(rect, handle), center, rotation);
              return (
                <span
                  key={handle}
                  aria-hidden="true"
                  title={labels.resizeHandle(handle)}
                  data-resize-handle={handle}
                  data-gesture-owner={item.id}
                  onPointerDown={(event) => {
                    if (!inMoveCore(item, { x: event.clientX, y: event.clientY })) return;
                    event.preventDefault();
                    event.stopPropagation();
                    startPointer(event, item, "move");
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (inMoveCore(item, { x: event.clientX, y: event.clientY })) {
                      callbacksRef.current.onSelect(item.id);
                    }
                  }}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    if (inMoveCore(item, { x: event.clientX, y: event.clientY })) {
                      callbacksRef.current.onEditRequest(item.id);
                    }
                  }}
                  className="absolute flex h-11 w-11 items-center justify-center"
                  style={{
                    left: handleCenter.x - 22,
                    top: handleCenter.y - 22,
                    cursor: handleCursors[handle],
                    pointerEvents: "auto",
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
    </div>
  );
}
