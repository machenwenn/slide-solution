import type { Prisma } from "@prisma/client";
import type { PositionedSlide } from "./deck-order";

function assertSameMembership(order: readonly string[], current: readonly PositionedSlide[]): void {
  if (new Set(order).size !== order.length || new Set(current.map((slide) => slide.id)).size !== current.length) {
    throw new RangeError("Slide order contains duplicate ids");
  }
  const currentIds = new Set(current.map((slide) => slide.id));
  if (order.length !== current.length || order.some((id) => !currentIds.has(id))) {
    throw new RangeError("Slide order does not match deck membership");
  }
}

export async function persistSlideOrder(
  tx: Prisma.TransactionClient,
  deckId: string,
  order: readonly string[],
  current: readonly PositionedSlide[],
): Promise<number> {
  assertSameMembership(order, current);
  const currentPositions = new Map(current.map((slide) => [slide.id, slide.position]));
  const changed = order
    .map((id, position) => ({ id, position }))
    .filter((slide) => currentPositions.get(slide.id) !== slide.position);
  if (changed.length === 0) return 0;
  const minimumCurrent = Math.min(0, ...current.map((slide) => slide.position));
  const temporaryBase = minimumCurrent - order.length - 1;
  for (const slide of changed) {
    await tx.slide.update({
      where: { id: slide.id, deckId },
      data: { position: temporaryBase - slide.position },
    });
  }
  for (const slide of changed) {
    await tx.slide.update({
      where: { id: slide.id, deckId },
      data: { position: slide.position },
    });
  }
  return changed.length * 2;
}
