"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  type CollisionDetection,
  type SensorDescriptor,
  type SensorOptions,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useState, type ReactNode } from "react";

// Shared dnd-kit plumbing (DESIGN.md §7: real touch drag&drop, with tap and
// keyboard alternatives kept in the slide components). Sensor policy:
// - PointerSensor (mouse/stylus): drag starts after 8px of movement, so plain
//   clicks still work.
// - TouchSensor: press-and-hold 120ms, then drag. A quick swipe (before the
//   delay or beyond 8px) keeps scrolling the page vertically — scroll is
//   preserved, only a deliberate hold grabs the card.
// - KeyboardSensor: arrow keys move the focused sortable item.
export function useDndSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );
}

// Sensor policy for the editor slide list (spec §4): mouse drag starts after
// 6px so plain clicks still select; touch requires a ~220ms press-and-hold
// with 8px tolerance so a quick swipe keeps scrolling the list; keyboard uses
// the sortable coordinate getter (pick up, move, drop, cancel with focus
// restored on the same keyed node).
export function useSlideListSensors(): SensorDescriptor<SensorOptions>[] {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

export interface DndKitProps {
  onDragEnd: (event: DragEndEvent) => void;
  /** Optional sensor override (e.g. useSlideListSensors for the editor). */
  sensors?: SensorDescriptor<SensorOptions>[];
  /** Defaults to closestCenter (sortable lists). DragOverlay + plain
   *  draggables should use pointerWithin (the original node doesn't move). */
  collisionDetection?: CollisionDetection;
  /** Rendered inside the DragOverlay while dragging (follows the finger). */
  overlay?: (activeId: UniqueIdentifier) => ReactNode;
  /** Notified when a drag starts and when it ends (drop or cancel), so a
   *  host layer can yield Escape to the active drag interaction. */
  onDragActiveChange?: (active: boolean) => void;
  children: ReactNode;
}

/**
 * Controlled DndContext: tracks the active drag id and renders the overlay
 * card that moves continuously under the pointer/finger.
 */
export function DndKit({ onDragEnd, overlay, children, collisionDetection = closestCenter, sensors: sensorsOverride, onDragActiveChange }: DndKitProps) {
  const defaultSensors = useDndSensors();
  const sensors = sensorsOverride ?? defaultSensors;
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={(e: DragStartEvent) => {
        setActiveId(e.active.id);
        onDragActiveChange?.(true);
      }}
      onDragEnd={(e: DragEndEvent) => {
        setActiveId(null);
        onDragActiveChange?.(false);
        onDragEnd(e);
      }}
      onDragCancel={() => {
        setActiveId(null);
        onDragActiveChange?.(false);
      }}
    >
      {children}
      <DragOverlay dropAnimation={null}>
        {activeId !== null && overlay ? overlay(activeId) : null}
      </DragOverlay>
    </DndContext>
  );
}

/** Floating card shown in the DragOverlay while dragging. */
export function DragOverlayCard({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-control border border-primary bg-surface px-4 py-3 text-lg text-ink opacity-95 shadow-raised">
      {children}
    </div>
  );
}
