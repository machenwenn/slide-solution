"use client";

import React from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { graphicModalInputTarget, graphicTextEntryTarget } from "../../../lib/graphic-keyboard";
import {
  clientToLogicalPoint,
  createGestureRotation,
  gestureHandleCenter,
  gestureHandleCursor,
  logicalPointToClient,
  logicalRectToClient,
  moveItemsByLogicalDeltaForSelection,
  rectanglesEqual,
  rectanglesFromItems,
  resizeGesture,
  rotationsEqual,
  rotationsFromItems,
  sampleGestureRotation,
  type GestureRotationState,
} from "./transformations";
import { sampleGestureMagnetism, type GestureGuide } from "./magnetism";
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
  GestureRotations,
  GestureViewport,
} from "./types";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export interface GraphicGestureLabels {
  readonly background: string;
  readonly element: (id: string) => string;
  readonly edit: (id: string) => string;
  readonly resizeHandle: (handle: GestureHandle) => string;
  readonly rotationHandle: (id: string) => string;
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
  readonly magnetismEnabled?: boolean;
  readonly onSelect: (id: string | null, options?: GestureSelectOptions) => void;
  readonly onSelectMany?: (ids: readonly string[], primaryId: string | null) => void;
  readonly onPreview: (rectangles: GestureRectangles, rotations?: GestureRotations) => void;
  readonly onCommit: (commit: GestureCommit) => void;
  readonly onCancel: () => void;
  readonly onEditRequest: (id: string) => void;
  readonly onEscape?: () => void;
}

interface PointerGesture {
  readonly pointerId: number;
  readonly kind: "move" | "resize" | "rotate";
  readonly targetId: string;
  readonly targetIds: readonly string[];
  readonly handle: GestureHandle | null;
  readonly startClient: GesturePoint;
  readonly startItems: readonly GestureItem[];
  readonly before: GestureRectangles;
  readonly beforeRotations: GestureRotations;
  readonly captureElement: HTMLElement;
  readonly rotationState: GestureRotationState | null;
  latest: GestureRectangles;
  latestRotations: GestureRotations;
  guides: readonly GestureGuide[];
  latestClient: GesturePoint;
  moved: boolean;
}

interface RotationDisplay {
  readonly id: string;
  readonly value: number;
  readonly center: GesturePoint;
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

function rotationHandleGeometry(rect: GestureRect, rotation: number) {
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  const north = rotateGesturePoint(gestureHandleCenter(rect, "n"), center, rotation);
  const x = north.x - center.x;
  const y = north.y - center.y;
  const distance = Math.hypot(x, y);
  const handle = distance === 0
    ? { x: north.x, y: north.y - 32 }
    : { x: north.x + x / distance * 32, y: north.y + y / distance * 32 };
  return { center, north, handle };
}

export function GraphicGestureOverlay(props: GraphicGestureOverlayProps) {
  const { items, disabled = false, editingId = null, viewport, labels, scopeId, lockRatio = false, magnetismEnabled = true } = props;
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
  const previewRotationsRef = useRef<GestureRotations | null>(null);
  const previewGuidesRef = useRef<readonly GestureGuide[]>([]);
  const rotationRefreshRef = useRef<(shiftKey: boolean) => void>(() => undefined);
  const magnetismRefreshRef = useRef<(altKey: boolean) => void>(() => undefined);
  const suppressClickRef = useRef(false);
  const pointerDownRef = useRef(false);
  const itemsRef = useRef(items);
  const callbacksRef = useRef(props);
  const selectionRef = useRef({ selectedIds, primaryId });
  const previousScopeRef = useRef(scopeId);
  const viewportKey = JSON.stringify(viewport);
  const previousViewportRef = useRef(viewportKey);
  const [preview, setPreview] = useState<GestureRectangles | null>(null);
  const [previewRotations, setPreviewRotations] = useState<GestureRotations | null>(null);
  const [guides, setGuides] = useState<readonly GestureGuide[]>([]);
  const [rotationDisplay, setRotationDisplay] = useState<RotationDisplay | null>(null);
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
    previewRotationsRef.current = null;
    previewGuidesRef.current = [];
    setPreview(null);
    setPreviewRotations(null);
    setGuides([]);
    setRotationDisplay(null);
  }, [cancelFrame]);

  const publishPreview = useCallback((
    rectangles: GestureRectangles,
    rotations?: GestureRotations,
    nextGuides: readonly GestureGuide[] = [],
  ) => {
    previewRef.current = rectangles;
    previewRotationsRef.current = rotations ?? null;
    previewGuidesRef.current = nextGuides;
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const latest = previewRef.current;
      if (!latest) return;
      const latestRotations = previewRotationsRef.current;
      setPreview(latest);
      setPreviewRotations(latestRotations);
      setGuides(previewGuidesRef.current);
      callbacksRef.current.onPreview(latest, latestRotations ?? undefined);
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
      callbacksRef.current.onPreview(before, pointer?.beforeRotations);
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
      if (event.key === "Alt" && !event.isComposing) {
        magnetismRefreshRef.current(true);
        return;
      }
      if (event.key === "Shift" && !event.isComposing) {
        rotationRefreshRef.current(true);
        return;
      }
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
    const keyup = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Alt") magnetismRefreshRef.current(false);
      if (event.key === "Shift") rotationRefreshRef.current(false);
    };
    const blur = () => cancelGestures();
    document.addEventListener("keydown", keydown);
    document.addEventListener("keyup", keyup);
    window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("keydown", keydown);
      document.removeEventListener("keyup", keyup);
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
    kind: "move" | "resize" | "rotate",
    handle: GestureHandle | null = null,
  ) => {
    if (disabled || editingId === item.id || pointerRef.current || marqueeRef.current ||
      event.button !== 0 || !event.isPrimary || (kind !== "rotate" && event.shiftKey)) return;
    if (kind === "move" && !item.operations.move) return;
    if (kind === "resize" && !item.operations.resize) return;
    if (kind === "rotate" && !item.operations.rotate) return;
    cancelGestures(false);
    const startItems = itemsRef.current;
    const before = rectanglesFromItems(startItems);
    const beforeRotations = rotationsFromItems(startItems);
    const startClient = { x: event.clientX, y: event.clientY };
    const captureElement = event.currentTarget;
    try {
      captureElement.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    const wasSelected = selectionRef.current.selectedIds.includes(item.id);
    const targetIds = kind === "rotate"
      ? [item.id]
      : wasSelected ? selectionRef.current.selectedIds : [item.id];
    pointerRef.current = {
      pointerId: event.pointerId,
      kind,
      targetId: item.id,
      targetIds,
      handle,
      startClient,
      startItems,
      before,
      beforeRotations,
      captureElement,
      rotationState: kind === "rotate" ? createGestureRotation(item, startClient, viewport) : null,
      latest: before,
      latestRotations: beforeRotations,
      guides: [],
      latestClient: startClient,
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

  const samplePointerRotation = (
    active: PointerGesture,
    currentClient: GesturePoint,
    shiftKey: boolean,
  ) => {
    const item = active.startItems.find((candidate) => candidate.id === active.targetId);
    if (!item || !active.rotationState) {
      return {
        rectangles: active.latest,
        rotations: active.latestRotations,
        state: active.rotationState,
        rotation: active.latestRotations[active.targetId] ?? 0,
      };
    }
    const rect = logicalRectToClient(viewport, item.rect);
    const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    if (Math.hypot(currentClient.x - center.x, currentClient.y - center.y) < 4) {
      return {
        rectangles: active.latest,
        rotations: active.latestRotations,
        state: active.rotationState,
        rotation: active.latestRotations[active.targetId] ?? 0,
      };
    }
    const sample = sampleGestureRotation(item, currentClient, viewport, active.rotationState, shiftKey);
    return {
      rectangles: active.before,
      rotations: { ...active.beforeRotations, [item.id]: sample.rotation },
      state: sample.state,
      rotation: sample.rotation,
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
    if (active.kind === "rotate") {
      const item = active.startItems.find((candidate) => candidate.id === active.targetId);
      if (!item) return;
      const rect = logicalRectToClient(viewport, item.rect);
      const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      if (Math.hypot(current.x - center.x, current.y - center.y) < 4) return;
      const sample = samplePointerRotation(active, current, event.shiftKey);
      pointerRef.current = {
        ...active,
        latest: sample.rectangles,
        latestRotations: sample.rotations,
        latestClient: current,
        rotationState: sample.state,
        moved: true,
      };
      publishPreview(sample.rectangles, sample.rotations);
      setRotationDisplay({
        id: item.id,
        value: sample.rotation,
        center: rotationHandleGeometry(rect, sample.rotation).handle,
      });
      event.preventDefault();
      return;
    }
    if (active.kind === "move") {
      const sample = sampleGestureMagnetism(
        active.startItems,
        active.targetIds,
        active.startClient,
        current,
        viewport,
        magnetismEnabled && !event.altKey,
        active.guides,
      );
      pointerRef.current = {
        ...active,
        latest: sample.rectangles,
        guides: sample.guides,
        latestClient: current,
        moved: true,
      };
      publishPreview(sample.rectangles, undefined, sample.guides);
      event.preventDefault();
      return;
    }
    const latest = resizeGesture(
      active.startItems,
      active.targetId,
      active.handle ?? "se",
      active.startClient,
      current,
      viewport,
      lockRatio,
    );
    pointerRef.current = { ...active, latest, latestClient: current, moved: true };
    publishPreview(latest);
    event.preventDefault();
  };

  const refreshMagnetism = (altKey: boolean) => {
    const active = pointerRef.current;
    if (active?.kind !== "move" || !active.moved) return;
    const sample = sampleGestureMagnetism(
      active.startItems,
      active.targetIds,
      active.startClient,
      active.latestClient,
      viewport,
      magnetismEnabled && !altKey,
      active.guides,
    );
    pointerRef.current = { ...active, latest: sample.rectangles, guides: sample.guides };
    publishPreview(sample.rectangles, undefined, sample.guides);
  };

  const refreshRotation = (shiftKey: boolean) => {
    const active = pointerRef.current;
    if (active?.kind !== "rotate" || !active.moved) return;
    const item = active.startItems.find((candidate) => candidate.id === active.targetId);
    if (!item) return;
    const sample = samplePointerRotation(active, active.latestClient, shiftKey);
    pointerRef.current = {
      ...active,
      latestRotations: sample.rotations,
      rotationState: sample.state,
    };
    publishPreview(sample.rectangles, sample.rotations);
    const rect = logicalRectToClient(viewport, item.rect);
    setRotationDisplay({
      id: item.id,
      value: sample.rotation,
      center: rotationHandleGeometry(rect, sample.rotation).handle,
    });
  };

  useIsomorphicLayoutEffect(() => {
    rotationRefreshRef.current = refreshRotation;
    magnetismRefreshRef.current = refreshMagnetism;
  });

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
    let latest = active.latest;
    let latestRotations = active.latestRotations;
    if (active.moved && active.kind === "rotate") {
      const sample = samplePointerRotation(active, current, event.shiftKey);
      latest = sample.rectangles;
      latestRotations = sample.rotations;
    } else if (active.moved) {
      if (active.kind === "move") {
        latest = sampleGestureMagnetism(
          active.startItems,
          active.targetIds,
          active.startClient,
          current,
          viewport,
          magnetismEnabled && !event.altKey,
          active.guides,
        ).rectangles;
      } else {
        latest = resizeGesture(
          active.startItems,
          active.targetId,
          active.handle ?? "se",
          active.startClient,
          current,
          viewport,
          lockRatio,
        );
      }
    }
    pointerRef.current = null;
    const hadPreview = previewRef.current !== null;
    resetPreview();
    if (active.captureElement.hasPointerCapture(event.pointerId)) {
      active.captureElement.releasePointerCapture(event.pointerId);
    }
    if (!active.moved) return;
    suppressClickRef.current = true;
    if (!rectanglesEqual(active.before, latest) ||
      !rotationsEqual(active.beforeRotations, latestRotations)) {
      callbacksRef.current.onCommit({
        before: active.before,
        after: latest,
        kind: active.kind,
        beforeRotations: active.beforeRotations,
        afterRotations: latestRotations,
      });
    } else if (hadPreview) {
      callbacksRef.current.onPreview(active.before, active.beforeRotations);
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
    const local = rotateGesturePoint(point, center, -(previewRotations?.[item.id] ?? item.rotation ?? 0));
    return local.x >= rect.x + rect.width / 4 && local.x <= rect.x + rect.width * 3 / 4 &&
      local.y >= rect.y + rect.height / 4 && local.y <= rect.y + rect.height * 3 / 4;
  };

  const resolveHandlePointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || pointerRef.current || marqueeRef.current || event.button !== 0 || !event.isPrimary) return;
    if (!(event.target instanceof HTMLElement)) return;
    const rotationElement = event.target.closest<HTMLElement>("[data-rotation-handle]");
    const rotationOwnerId = rotationElement?.dataset.gestureOwner;
    if (rotationElement && rotationOwnerId && selectedIds.length === 1 && rotationOwnerId === primaryId) {
      const item = itemsRef.current.find((candidate) => candidate.id === rotationOwnerId);
      if (item && editingId !== item.id && item.operations.rotate) {
        event.preventDefault();
        event.stopPropagation();
        startPointer(event, item, "rotate");
        return;
      }
    }
    const element = event.target.closest<HTMLElement>("[data-resize-handle]");
    const ownerId = element?.dataset.gestureOwner;
    const handle = handles.find((candidate) => candidate === element?.dataset.resizeHandle);
    if (!element || !ownerId || !handle || selectedIds.length !== 1 || ownerId !== primaryId) return;
    const item = itemsRef.current.find((candidate) => candidate.id === ownerId);
    if (!item || editingId === item.id || !item.operations.resize) return;
    const rect = logicalRectToClient(viewport, preview?.[item.id] ?? item.rect);
    const rotation = previewRotations?.[item.id] ?? item.rotation ?? 0;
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
    const rotation = previewRotations?.[item.id] ?? item.rotation ?? 0;
    return { item, rect, rotation, bounds: rotatedRectBounds(rect, rotation) };
  });
  const primaryGeometry = geometry.find(({ item }) => item.id === primaryId && selectedIds.length === 1);
  const primaryInteractive = primaryGeometry
    ? !disabled && primaryGeometry.item.id !== editingId
    : false;
  const selectedBounds = collectiveBounds(geometry.flatMap(({ item, bounds }) =>
    selectedIds.length > 1 && selectedIds.includes(item.id) ? [bounds] : [],
  ));
  const movementGuides = guides.map((guide) => {
    const vertical = guide.axis === "x";
    const start = logicalPointToClient(viewport, vertical
      ? { x: guide.position, y: 0 }
      : { x: 0, y: guide.position });
    const end = logicalPointToClient(viewport, vertical
      ? { x: guide.position, y: viewport.logicalSize.height }
      : { x: viewport.logicalSize.width, y: guide.position });
    return { guide, vertical, start, end };
  });

  const renderItem = ({ item, rect, rotation, bounds }: typeof geometry[number]) => {
    const selected = selectedIds.includes(item.id);
    const marqueeMember = marquee?.memberIds.includes(item.id) ?? false;
    const interactive = !disabled && item.id !== editingId && item.hitTest !== false;
    const focusable = !disabled && item.id !== editingId && (interactive || selected);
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
          tabIndex={focusable ? 0 : -1}
          aria-label={labels.element(item.id)}
          aria-description={labels.edit(item.id)}
          aria-pressed={selected}
          aria-disabled={!focusable}
          data-gesture-id={item.id}
          data-gesture-primary={item.id === primaryId && selected ? "true" : undefined}
          data-gesture-marquee-member={marqueeMember ? "true" : undefined}
          onFocus={() => {
            if (focusable && !pointerDownRef.current && !pointerRef.current && !marqueeRef.current) {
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
          zIndex: 0,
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
      <div
        data-gesture-selection-layer
        style={{ position: "absolute", inset: 0, zIndex: 20, pointerEvents: "none" }}
      >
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
        {movementGuides.map(({ guide, vertical, start, end }) => (
          <span
            key={guide.axis}
            aria-hidden="true"
            data-movement-guide={guide.axis}
            data-guide-target={guide.targetId}
            data-guide-position={guide.position}
            className={`absolute border-primary ${vertical ? "border-l border-dashed" : "border-t border-dashed"}`}
            style={{
              left: start.x,
              top: start.y,
              width: vertical ? 0 : end.x - start.x,
              height: vertical ? end.y - start.y : 0,
              pointerEvents: "none",
            }}
          />
        ))}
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
                    cursor: gestureHandleCursor(handle, rotation),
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
        {primaryGeometry && primaryInteractive && primaryGeometry.item.operations.rotate
          ? (() => {
              const { item, rect, rotation } = primaryGeometry;
              const geometry = rotationHandleGeometry(rect, rotation);
              const connectorLength = Math.hypot(
                geometry.handle.x - geometry.north.x,
                geometry.handle.y - geometry.north.y,
              );
              const connectorAngle = Math.atan2(
                geometry.handle.y - geometry.north.y,
                geometry.handle.x - geometry.north.x,
              ) * 180 / Math.PI;
              return (
                <>
                  <span
                    aria-hidden="true"
                    data-rotation-connector
                    className="absolute h-px bg-primary"
                    style={{
                      left: geometry.north.x,
                      top: geometry.north.y,
                      width: connectorLength,
                      transform: `rotate(${connectorAngle}deg)`,
                      transformOrigin: "0 0",
                      pointerEvents: "none",
                    }}
                  />
                  <span
                    aria-hidden="true"
                    title={labels.rotationHandle(item.id)}
                    data-rotation-handle={item.id}
                    data-gesture-owner={item.id}
                    className="absolute flex h-11 w-11 cursor-grab items-center justify-center active:cursor-grabbing"
                    style={{
                      left: geometry.handle.x - 22,
                      top: geometry.handle.y - 22,
                      pointerEvents: "auto",
                      touchAction: "none",
                    }}
                  >
                    <span className="block h-3.5 w-3.5 rounded-full border-2 border-primary bg-surface" />
                  </span>
                  {rotationDisplay?.id === item.id ? (
                    <span
                      aria-hidden="true"
                      data-rotation-value={rotationDisplay.value}
                      className="absolute whitespace-nowrap text-xs text-ink"
                      style={{
                        left: rotationDisplay.center.x + 26,
                        top: rotationDisplay.center.y - 12,
                        pointerEvents: "none",
                      }}
                    >
                      {Math.round(rotationDisplay.value * 10) / 10}°
                    </span>
                  ) : null}
                </>
              );
            })()
          : null}
      </div>
    </div>
  );
}
