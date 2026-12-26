import type { Prisma } from "@prisma/client";
import { getSlideDefinition, type SlideData } from "@slide-solution/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({
  prisma: {
    deck: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("../media/lifecycle", () => {
  class MediaServiceError extends Error {}
  return {
    getOwnedMediaDescriptor: vi.fn().mockResolvedValue({ id: "media-new" }),
    MediaServiceError,
  };
});

import { prisma } from "../db";
import { decksRouter } from "./decks";

const pm = prisma as unknown as {
  deck: { findUnique: ReturnType<typeof vi.fn> };
  $transaction: ReturnType<typeof vi.fn>;
};

interface DeckRow {
  id: string;
  ownerId: string;
  title: string;
  version: number;
  structureVersion: number;
}

interface SlideRow {
  id: string;
  deckId: string;
  position: number;
  type: string;
  data: unknown;
  timerSeconds: number | null;
  imageId: string | null;
  speakerNotes: string | null;
  version: number;
}

interface OperationRow {
  key: string;
  deckId: string;
  ownerId: string;
  kind: string;
  payloadHash: string;
  resultJson: string | null;
  createdAt: Date;
}

interface FrozenSlide {
  sessionId: string;
  id: string;
  position: number;
  data: unknown;
  speakerNotes: string | null;
}

interface FakeState {
  deck: DeckRow;
  slides: SlideRow[];
  operations: Map<string, OperationRow>;
  sessionSlides: FrozenSlide[];
  nextSlideId: number;
  positionUpdates: { id: string; position: number }[];
  updateAttempts: number;
  failOnUpdateAt: number | null;
  lockCount: number;
}

interface SlideFindManyArgs {
  where: {
    deckId: string;
    id?: string | { in?: string[]; notIn?: string[]; not?: string };
  };
  orderBy?: { position: "asc" };
  select?: Record<string, boolean>;
}

const clone = <T>(value: T): T => structuredClone(value);

function defaultData(type: "poll" | "pickanswer" | "leaderboard"): SlideData {
  const definition = getSlideDefinition(type);
  if (!definition) throw new Error(`Missing ${type} definition`);
  return definition.defaultData();
}

function slide(id: string, position: number, overrides: Partial<SlideRow> = {}): SlideRow {
  return {
    id,
    deckId: "deck1",
    position,
    type: "poll",
    data: defaultData("poll"),
    timerSeconds: null,
    imageId: `media-${id}`,
    speakerNotes: `note-${id}`,
    version: 0,
    ...overrides,
  };
}

function businessSnapshot(state: FakeState) {
  return clone({
    deck: state.deck,
    slides: state.slides,
    operations: [...state.operations],
    sessionSlides: state.sessionSlides,
  });
}

function orderedSlides(state: FakeState): SlideRow[] {
  return state.slides
    .filter((row) => row.deckId === state.deck.id)
    .sort((a, b) => a.position - b.position);
}

function useFakeDatabase(initialSlides: SlideRow[], structureVersion = 0): FakeState {
  const state: FakeState = {
    deck: {
      id: "deck1",
      ownerId: "owner1",
      title: "Deck",
      version: 0,
      structureVersion,
    },
    slides: clone(initialSlides),
    operations: new Map(),
    sessionSlides: initialSlides.map((row) => ({
      sessionId: "session1",
      id: row.id,
      position: row.position,
      data: clone(row.data),
      speakerNotes: row.speakerNotes,
    })),
    nextSlideId: 1,
    positionUpdates: [],
    updateAttempts: 0,
    failOnUpdateAt: null,
    lockCount: 0,
  };

  const assertPositionAvailable = (deckId: string, position: number, exceptId?: string) => {
    if (state.slides.some((row) => row.deckId === deckId && row.position === position && row.id !== exceptId)) {
      throw new Error(`unique(deckId, position): ${position}`);
    }
  };

  const findMany = (args: SlideFindManyArgs) => {
    const idFilter = args.where.id;
    const rows = state.slides
      .filter((row) => row.deckId === args.where.deckId)
      .filter((row) => {
        if (idFilter === undefined) return true;
        if (typeof idFilter === "string") return row.id === idFilter;
        if (idFilter.in && !idFilter.in.includes(row.id)) return false;
        if (idFilter.notIn && idFilter.notIn.includes(row.id)) return false;
        if (idFilter.not && idFilter.not === row.id) return false;
        return true;
      })
      .sort((a, b) => a.position - b.position)
      .map((row) => {
        if (!args.select) return clone(row);
        return Object.fromEntries(
          Object.entries(args.select)
            .filter(([, selected]) => selected)
            .map(([key]) => [key, clone(row[key as keyof SlideRow])]),
        );
      });
    return Promise.resolve(rows);
  };

  const tx = {
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join(" ");
      if (sql.includes('INSERT INTO "StructuralOperation"')) {
        const key = String(values[0]);
        if (state.operations.has(key)) return Promise.resolve([]);
        state.operations.set(key, {
          key,
          deckId: String(values[1]),
          ownerId: String(values[2]),
          kind: String(values[3]),
          payloadHash: String(values[4]),
          resultJson: null,
          createdAt: new Date(),
        });
        return Promise.resolve([{ key }]);
      }
      if (sql.includes('FROM "Deck"') && sql.includes("FOR UPDATE")) {
        state.lockCount += 1;
        return Promise.resolve([clone(state.deck)]);
      }
      return Promise.reject(new Error(`Unexpected raw query: ${sql}`));
    },
    deck: {
      update: ({ data }: { data: { structureVersion: { increment: number } } }) => {
        state.deck.structureVersion += data.structureVersion.increment;
        return Promise.resolve(clone(state.deck));
      },
    },
    structuralOperation: {
      deleteMany: ({ where }: { where: { createdAt: { lt: Date } } }) => {
        let count = 0;
        for (const [key, operation] of state.operations) {
          if (operation.createdAt < where.createdAt.lt) {
            state.operations.delete(key);
            count += 1;
          }
        }
        return Promise.resolve({ count });
      },
      findUnique: ({ where }: { where: { key: string } }) =>
        Promise.resolve(clone(state.operations.get(where.key) ?? null)),
      update: ({ where, data }: { where: { key: string }; data: { resultJson: string } }) => {
        const operation = state.operations.get(where.key);
        if (!operation) return Promise.reject(new Error("Operation not found"));
        operation.resultJson = data.resultJson;
        return Promise.resolve(clone(operation));
      },
      delete: ({ where }: { where: { key: string } }) => {
        state.operations.delete(where.key);
        return Promise.resolve({});
      },
    },
    slide: {
      findMany: findMany,
      findUnique: ({ where }: { where: { id: string; deckId?: string } }) =>
        Promise.resolve(clone(state.slides.find((row) =>
          row.id === where.id && (where.deckId === undefined || row.deckId === where.deckId),
        ) ?? null)),
      findUniqueOrThrow: ({ where }: { where: { id: string } }) => {
        const row = state.slides.find((candidate) => candidate.id === where.id);
        return row ? Promise.resolve(clone(row)) : Promise.reject(new Error("Slide not found"));
      },
      count: ({ where }: { where: { deckId: string } }) =>
        Promise.resolve(state.slides.filter((row) => row.deckId === where.deckId).length),
      create: ({ data }: { data: Partial<SlideRow> & Pick<SlideRow, "deckId" | "position" | "type" | "data"> }) => {
        assertPositionAvailable(data.deckId, data.position);
        const row: SlideRow = {
          id: `generated-${state.nextSlideId++}`,
          deckId: data.deckId,
          position: data.position,
          type: data.type,
          data: clone(data.data),
          timerSeconds: data.timerSeconds ?? null,
          imageId: data.imageId ?? null,
          speakerNotes: data.speakerNotes ?? null,
          version: 0,
        };
        state.slides.push(row);
        return Promise.resolve(clone(row));
      },
      update: ({ where, data }: { where: { id: string; deckId?: string }; data: Partial<SlideRow> }) => {
        state.updateAttempts += 1;
        if (state.failOnUpdateAt === state.updateAttempts) {
          return Promise.reject(new Error("injected update failure"));
        }
        const row = state.slides.find((candidate) =>
          candidate.id === where.id && (where.deckId === undefined || candidate.deckId === where.deckId),
        );
        if (!row) return Promise.reject(new Error("Slide not found"));
        if (data.position !== undefined) {
          assertPositionAvailable(row.deckId, data.position, row.id);
          state.positionUpdates.push({ id: row.id, position: data.position });
        }
        Object.assign(row, clone(data));
        return Promise.resolve(clone(row));
      },
      delete: ({ where }: { where: { id: string } }) => {
        const index = state.slides.findIndex((row) => row.id === where.id);
        if (index === -1) return Promise.reject(new Error("Slide not found"));
        const [deleted] = state.slides.splice(index, 1);
        return Promise.resolve(clone(deleted));
      },
      deleteMany: ({ where }: { where: { deckId: string; id: { in: string[] } } }) => {
        const before = state.slides.length;
        state.slides = state.slides.filter((row) =>
          row.deckId !== where.deckId || !where.id.in.includes(row.id),
        );
        return Promise.resolve({ count: before - state.slides.length });
      },
    },
  } as unknown as Prisma.TransactionClient;

  let tail = Promise.resolve();
  pm.deck.findUnique.mockImplementation(() => Promise.resolve(clone(state.deck)));
  pm.$transaction.mockImplementation((callback: (transaction: Prisma.TransactionClient) => Promise<unknown>) => {
    const run = tail.then(async () => {
      const snapshot = businessSnapshot(state);
      try {
        return await callback(tx);
      } catch (error) {
        state.deck = snapshot.deck;
        state.slides = snapshot.slides;
        state.operations = new Map(snapshot.operations);
        state.sessionSlides = snapshot.sessionSlides;
        throw error;
      }
    });
    tail = run.then(() => undefined, () => undefined);
    return run;
  });
  return state;
}

function caller() {
  return decksRouter.createCaller({
    user: {
      id: "owner1",
      email: "owner@example.test",
      displayName: null,
      createdAt: new Date(),
    },
    ip: "127.0.0.1",
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("deck structural operation contracts", () => {
  it("appends an add and replays the complete result without a second effect", async () => {
    const state = useFakeDatabase([slide("a", 0), slide("b", 1)], 4);
    const input = {
      id: "deck1",
      type: "poll" as const,
      structureVersion: 4,
      operationKey: "op-add",
    };

    const created = await caller().addSlide(input);
    expect(created.position).toBe(2);
    expect(created.structureVersion).toBe(5);
    const replayed = await caller().addSlide(input);
    expect(replayed.id).toBe(created.id);
    expect(replayed.structureVersion).toBe(5);
    expect(orderedSlides(state).map((row) => row.id)).toEqual(["a", "b", created.id]);
    expect(state.deck.structureVersion).toBe(5);
    expect(state.lockCount).toBe(1);
  });

  it("keeps automatic leaderboard creation for a quiz add", async () => {
    const state = useFakeDatabase([]);
    const created = await caller().addSlide({
      id: "deck1",
      type: "pickanswer",
      structureVersion: 0,
      operationKey: "op-quiz-add",
    });

    expect(created.createdSlideIds).toHaveLength(2);
    expect(created.createdSlides.map((row) => row.type)).toEqual(["pickanswer", "leaderboard"]);
    expect(orderedSlides(state).map((row) => row.position)).toEqual([0, 1]);
  });

  it("moves first to last and back while preserving notes, media and frozen sessions", async () => {
    const state = useFakeDatabase([slide("a", 0), slide("b", 1), slide("c", 2)]);
    const frozen = clone(state.sessionSlides);
    const originalA = clone(state.slides.find((row) => row.id === "a"));
    const input = {
      deckId: "deck1",
      slideId: "a",
      toIndex: 2,
      structureVersion: 0,
      operationKey: "op-move",
    };

    await caller().moveSlide(input);
    expect(orderedSlides(state).map((row) => row.id)).toEqual(["b", "c", "a"]);
    expect(state.slides.find((row) => row.id === "a")).toMatchObject({
      speakerNotes: originalA?.speakerNotes,
      imageId: originalA?.imageId,
      data: originalA?.data,
    });
    expect(state.sessionSlides).toEqual(frozen);
    const updates = state.positionUpdates.length;
    await caller().moveSlide(input);
    expect(state.positionUpdates).toHaveLength(updates);
    expect(state.deck.structureVersion).toBe(1);

    await caller().moveSlide({ ...input, toIndex: 0, structureVersion: 1, operationKey: "op-move-back" });
    expect(orderedSlides(state).map((row) => row.id)).toEqual(["a", "b", "c"]);
    expect(state.sessionSlides).toEqual(frozen);
  });

  it("uses four position updates for an adjacent move on a long deck and zero for a no-op", async () => {
    const initial = Array.from({ length: 1000 }, (_, index) => slide(`s${index}`, index));
    const state = useFakeDatabase(initial);

    await caller().moveSlide({
      deckId: "deck1",
      slideId: "s500",
      toIndex: 501,
      structureVersion: 0,
      operationKey: "op-long-move",
    });
    expect(state.positionUpdates).toHaveLength(4);
    expect(orderedSlides(state).slice(499, 502).map((row) => row.id)).toEqual(["s499", "s501", "s500"]);

    await caller().moveSlide({
      deckId: "deck1",
      slideId: "s500",
      toIndex: 501,
      structureVersion: 1,
      operationKey: "op-noop-move",
    });
    expect(state.positionUpdates).toHaveLength(4);
    expect(state.deck.structureVersion).toBe(2);
  });

  it("rolls back stale and missing-target operations without changing version or order", async () => {
    const state = useFakeDatabase([slide("a", 0), slide("b", 1)], 7);
    const before = businessSnapshot(state);

    await expect(caller().moveSlide({
      deckId: "deck1",
      slideId: "a",
      toIndex: 1,
      structureVersion: 6,
      operationKey: "op-stale",
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(businessSnapshot(state)).toEqual(before);

    await expect(caller().deleteSlide({
      deckId: "deck1",
      slideId: "missing",
      structureVersion: 7,
      operationKey: "op-missing",
    })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(businessSnapshot(state)).toEqual(before);
  });

  it("deletes one or many slides, replays deletes and preserves frozen copies", async () => {
    const state = useFakeDatabase([slide("a", 0), slide("b", 1), slide("c", 2), slide("d", 3)]);
    const frozen = clone(state.sessionSlides);
    const input = {
      deckId: "deck1",
      slideId: "b",
      structureVersion: 0,
      operationKey: "op-delete",
    };

    await caller().deleteSlide(input);
    expect(orderedSlides(state).map((row) => row.id)).toEqual(["a", "c", "d"]);
    expect(orderedSlides(state).map((row) => row.position)).toEqual([0, 1, 2]);
    await caller().deleteSlide(input);
    expect(state.deck.structureVersion).toBe(1);

    await caller().deleteSlides({
      deckId: "deck1",
      slideIds: ["a", "d"],
      structureVersion: 1,
      operationKey: "op-delete-group",
    });
    expect(orderedSlides(state).map((row) => row.id)).toEqual(["c"]);
    expect(orderedSlides(state)[0]?.position).toBe(0);
    expect(state.sessionSlides).toEqual(frozen);

    const before = businessSnapshot(state);
    await expect(caller().deleteSlides({
      deckId: "deck1",
      slideIds: ["c", "missing"],
      structureVersion: 2,
      operationKey: "op-delete-missing",
    })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(businessSnapshot(state)).toEqual(before);
  });

  it("restores full slide content at a position and replays the same identity", async () => {
    const state = useFakeDatabase([slide("a", 0), slide("c", 1)], 3);
    const data = { ...defaultData("poll"), title: "Restored" };
    const input = {
      deckId: "deck1",
      structureVersion: 3,
      position: 1,
      type: "poll" as const,
      data,
      timerSeconds: 20,
      speakerNotes: "  private note  ",
      imageId: "media-new",
      operationKey: "op-restore",
    };

    const restored = await caller().restoreSlide(input);
    expect(orderedSlides(state).map((row) => row.id)).toEqual(["a", restored.id, "c"]);
    expect(state.slides.find((row) => row.id === restored.id)).toMatchObject({
      speakerNotes: "  private note  ",
      imageId: "media-new",
      data,
      timerSeconds: 20,
      position: 1,
    });
    const replayed = await caller().restoreSlide(input);
    expect(replayed.id).toBe(restored.id);
    expect(state.slides).toHaveLength(3);
    expect(state.deck.structureVersion).toBe(4);
  });

  it("restores exactly a group in input identity order without adding a leaderboard", async () => {
    const state = useFakeDatabase([slide("a", 0), slide("d", 1)]);
    const input = {
      deckId: "deck1",
      structureVersion: 0,
      operationKey: "op-restore-group",
      slides: [
        {
          position: 2,
          type: "pickanswer" as const,
          data: defaultData("pickanswer"),
          timerSeconds: 20,
          speakerNotes: "quiz note",
          imageId: null,
        },
        {
          position: 1,
          type: "leaderboard" as const,
          data: defaultData("leaderboard"),
          timerSeconds: null,
          speakerNotes: "board note",
          imageId: null,
        },
      ],
    };

    const restored = await caller().restoreSlides(input);
    expect(restored.createdSlideIds).toHaveLength(2);
    expect(restored.createdSlides.map((row) => row.type)).toEqual(["pickanswer", "leaderboard"]);
    expect(orderedSlides(state).map((row) => row.type)).toEqual(["poll", "leaderboard", "pickanswer", "poll"]);
    expect(state.slides).toHaveLength(4);
    const replayed = await caller().restoreSlides(input);
    expect(replayed.createdSlideIds).toEqual(restored.createdSlideIds);
    expect(state.slides).toHaveLength(4);
    expect(state.deck.structureVersion).toBe(1);
  });

  it("rolls back order, version and operation registry after a mid-transaction failure", async () => {
    const state = useFakeDatabase([slide("a", 0), slide("b", 1), slide("c", 2)], 5);
    const before = businessSnapshot(state);
    state.failOnUpdateAt = 2;

    await expect(caller().moveSlide({
      deckId: "deck1",
      slideId: "a",
      toIndex: 2,
      structureVersion: 5,
      operationKey: "op-failure",
    })).rejects.toThrow("injected update failure");
    expect(businessSnapshot(state)).toEqual(before);
  });

  it("serializes concurrent add and delete on the same expected version", async () => {
    const state = useFakeDatabase([slide("a", 0)]);
    const frozen = clone(state.sessionSlides);
    const results = await Promise.allSettled([
      caller().addSlide({
        id: "deck1",
        type: "poll",
        structureVersion: 0,
        operationKey: "op-concurrent-add",
      }),
      caller().deleteSlide({
        deckId: "deck1",
        slideId: "a",
        structureVersion: 0,
        operationKey: "op-concurrent-delete",
      }),
    ]);

    expect(results[0]?.status).toBe("fulfilled");
    expect(results[1]?.status).toBe("rejected");
    expect(orderedSlides(state).map((row) => row.position)).toEqual([0, 1]);
    expect(state.deck.structureVersion).toBe(1);
    expect(state.sessionSlides).toEqual(frozen);
  });
});
