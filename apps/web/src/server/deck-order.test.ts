import type { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import {
  insertSlideGroupOrder,
  insertSlideOrder,
  moveSlideOrder,
  removeSlideOrder,
  type PositionedSlide,
} from "./deck-order";
import { persistSlideOrder } from "./deck-order-persistence";

describe("pure slide ordering", () => {
  it("moves first to last and last to first without losing ids", () => {
    expect(moveSlideOrder(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
    expect(moveSlideOrder(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
  });

  it("keeps a no-op and clamps destinations like the existing contract", () => {
    expect(moveSlideOrder(["a", "b", "c"], "b", 1)).toEqual(["a", "b", "c"]);
    expect(moveSlideOrder(["a", "b", "c"], "a", 99)).toEqual(["b", "c", "a"]);
    expect(moveSlideOrder(["a", "b", "c"], "c", -5)).toEqual(["c", "a", "b"]);
  });

  it("rejects missing ids, duplicate ids and non-integer destinations", () => {
    expect(moveSlideOrder(["a", "b"], "missing", 0)).toBeNull();
    expect(() => moveSlideOrder(["a", "a"], "a", 0)).toThrow(RangeError);
    expect(() => moveSlideOrder(["a", "b"], "a", 0.5)).toThrow(RangeError);
  });

  it("inserts one slide or a group at deterministic positions", () => {
    expect(insertSlideOrder(["a", "b"], "new", 1)).toEqual(["a", "new", "b"]);
    expect(insertSlideOrder(["a", "b"], "new", 99)).toEqual(["a", "b", "new"]);
    expect(
      insertSlideGroupOrder(["a", "d"], [
        { id: "c", position: 2 },
        { id: "b", position: 1 },
      ]),
    ).toEqual(["a", "b", "c", "d"]);
    expect(() => insertSlideOrder(["a"], "a", 0)).toThrow(RangeError);
  });

  it("removes exactly the requested id set", () => {
    expect(removeSlideOrder(["a", "b", "c", "d"], ["b", "d"])).toEqual(["a", "c"]);
    expect(() => removeSlideOrder(["a", "b"], ["a", "a"])).toThrow(RangeError);
  });
});

function persistenceFixture(current: PositionedSlide[]) {
  const positions = new Map(current.map((slide) => [slide.id, slide.position]));
  const updates: { id: string; position: number }[] = [];
  const update = vi.fn(({ where, data }: { where: { id: string }; data: { position: number } }) => {
    for (const [id, position] of positions) {
      if (id !== where.id && position === data.position) {
        throw new Error(`unique position ${data.position}`);
      }
    }
    positions.set(where.id, data.position);
    updates.push({ id: where.id, position: data.position });
    return Promise.resolve({});
  });
  const tx = { slide: { update } } as unknown as Prisma.TransactionClient;
  return { tx, update, updates, positions };
}

describe("persistSlideOrder", () => {
  it("uses collision-free temporary positions for a full reorder", async () => {
    const fixture = persistenceFixture([
      { id: "a", position: 0 },
      { id: "b", position: 1 },
      { id: "c", position: 2 },
    ]);

    await expect(persistSlideOrder(fixture.tx, "deck", ["b", "c", "a"], [
      { id: "a", position: 0 },
      { id: "b", position: 1 },
      { id: "c", position: 2 },
    ])).resolves.toBe(6);

    expect(fixture.updates).toEqual([
      { id: "b", position: -4 },
      { id: "c", position: -5 },
      { id: "a", position: -6 },
      { id: "b", position: 0 },
      { id: "c", position: 1 },
      { id: "a", position: 2 },
    ]);
  });

  it("rewrites only changed rows for an adjacent move", async () => {
    const current = [
      { id: "a", position: 0 },
      { id: "b", position: 1 },
      { id: "c", position: 2 },
      { id: "d", position: 3 },
    ];
    const fixture = persistenceFixture(current);

    await expect(persistSlideOrder(fixture.tx, "deck", ["a", "c", "b", "d"], current)).resolves.toBe(4);
    expect(fixture.updates).toEqual([
      { id: "c", position: -6 },
      { id: "b", position: -7 },
      { id: "c", position: 1 },
      { id: "b", position: 2 },
    ]);
  });

  it("does not write for a no-op", async () => {
    const current = [{ id: "a", position: 0 }, { id: "b", position: 1 }];
    const fixture = persistenceFixture(current);
    await expect(persistSlideOrder(fixture.tx, "deck", ["a", "b"], current)).resolves.toBe(0);
    expect(fixture.update).not.toHaveBeenCalled();
  });

  it("avoids both current negative positions and final positions during restore", async () => {
    const current = [
      { id: "a", position: 0 },
      { id: "b", position: 1 },
      { id: "new", position: -2 },
    ];
    const fixture = persistenceFixture(current);

    await expect(persistSlideOrder(fixture.tx, "deck", ["new", "a", "b"], current)).resolves.toBe(6);
    expect(fixture.updates.slice(0, 3).every((update) => update.position < -2)).toBe(true);
    expect(Object.fromEntries(fixture.positions)).toEqual({ a: 1, b: 2, new: 0 });
  });

  it("rejects a permutation that does not match deck membership", async () => {
    const current = [{ id: "a", position: 0 }];
    const fixture = persistenceFixture(current);
    await expect(persistSlideOrder(fixture.tx, "deck", ["b"], current)).rejects.toThrow(RangeError);
    expect(fixture.update).not.toHaveBeenCalled();
  });
});
