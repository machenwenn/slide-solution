export interface PositionedSlide {
  id: string;
  position: number;
}

export interface SlideInsertion {
  id: string;
  position: number;
}

function assertUniqueIds(ids: readonly string[]): void {
  if (new Set(ids).size !== ids.length) {
    throw new RangeError("Slide order contains duplicate ids");
  }
}

function assertIntegerPosition(position: number): void {
  if (!Number.isInteger(position)) {
    throw new RangeError("Slide position must be an integer");
  }
}

export function moveSlideOrder(
  order: readonly string[],
  slideId: string,
  toIndex: number,
): string[] | null {
  assertUniqueIds(order);
  assertIntegerPosition(toIndex);
  const from = order.indexOf(slideId);
  if (from === -1) return null;
  const to = Math.max(0, Math.min(order.length - 1, toIndex));
  const reordered = [...order];
  const [moved] = reordered.splice(from, 1);
  if (!moved) return null;
  reordered.splice(to, 0, moved);
  return reordered;
}

export function insertSlideOrder(
  order: readonly string[],
  createdId: string,
  position: number,
): string[] {
  assertUniqueIds(order);
  assertIntegerPosition(position);
  if (order.includes(createdId)) {
    throw new RangeError("Inserted slide id already exists");
  }
  const insertAt = Math.max(0, Math.min(order.length, position));
  const reordered = [...order];
  reordered.splice(insertAt, 0, createdId);
  return reordered;
}

export function insertSlideGroupOrder(
  order: readonly string[],
  insertions: readonly SlideInsertion[],
): string[] {
  assertUniqueIds(order);
  assertUniqueIds(insertions.map((insertion) => insertion.id));
  const reordered = [...order];
  const members = insertions
    .map((insertion, index) => ({ insertion, index }))
    .sort((a, b) => a.insertion.position - b.insertion.position || a.index - b.index);
  for (const { insertion } of members) {
    assertIntegerPosition(insertion.position);
    reordered.splice(
      Math.max(0, Math.min(reordered.length, insertion.position)),
      0,
      insertion.id,
    );
    assertUniqueIds(reordered);
  }
  return reordered;
}

export function removeSlideOrder(
  order: readonly string[],
  removedIds: readonly string[],
): string[] {
  assertUniqueIds(order);
  assertUniqueIds(removedIds);
  const removed = new Set(removedIds);
  return order.filter((id) => !removed.has(id));
}
