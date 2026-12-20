"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  type CollisionDetection,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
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

export interface DndKitProps {
  onDragEnd: (event: DragEndEvent) => void;
  /** Defaults to closestCenter (sortable lists). DragOverlay + plain
   *  draggables should use pointerWithin (the original node doesn't move). */
  collisionDetection?: CollisionDetection;
  /** Rendered inside the DragOverlay while dragging (follows the finger). */
  overlay?: (activeId: UniqueIdentifier) => ReactNode;
  children: ReactNode;
}

/**
 * Controlled DndContext: tracks the active drag id and renders the overlay
 * card that moves continuously under the pointer/finger.
 */
export function DndKit({ onDragEnd, overlay, children, collisionDetection = closestCenter }: DndKitProps) {
  const sensors = useDndSensors();
  const [activeId, setActiveId] = useState<UniqueIdentifier | null>(null);
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={(e: DragStartEvent) => setActiveId(e.active.id)}
      onDragEnd={(e: DragEndEvent) => {
        setActiveId(null);
        onDragEnd(e);
      }}
      onDragCancel={() => setActiveId(null)}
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
