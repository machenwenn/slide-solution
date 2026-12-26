import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({
  prisma: { $transaction: vi.fn() },
}));

import { prisma } from "../db";
import { admitParticipant } from "./participant-admission";

const pm = prisma as unknown as { $transaction: ReturnType<typeof vi.fn> };

type TransactionCallback = (tx: unknown) => unknown;

function transactionResult(result: unknown) {
  return Promise.resolve(result);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("admitParticipant", () => {
  it("locks the session and inserts below the persisted capacity", async () => {
    const participant = { id: "p1", sessionId: "s1" };
    const query = vi.fn((strings: TemplateStringsArray) => {
      expect(strings.join(" ")).toContain("FOR UPDATE");
      return Promise.resolve([{ id: "s1", status: "running" }]);
    });
    const tx = {
      $queryRaw: query,
      participant: {
        count: vi.fn().mockResolvedValue(999),
        create: vi.fn().mockResolvedValue(participant),
      },
    };
    pm.$transaction.mockImplementation((callback: TransactionCallback) =>
      transactionResult(callback(tx)),
    );

    await expect(admitParticipant("s1", "Alice", "token", 1_000)).resolves.toEqual({
      ok: true,
      participant,
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(tx.participant.count).toHaveBeenCalledWith({ where: { sessionId: "s1" } });
    expect(tx.participant.create).toHaveBeenCalledWith({
      data: { sessionId: "s1", displayName: "Alice", reconnectToken: "token" },
    });
  });

  it("rejects at capacity without inserting", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: "s1", status: "running" }]),
      participant: { count: vi.fn().mockResolvedValue(1_000), create: vi.fn() },
    };
    pm.$transaction.mockImplementation((callback: TransactionCallback) =>
      transactionResult(callback(tx)),
    );

    await expect(admitParticipant("s1", "Alice", "token", 1_000)).resolves.toEqual({
      ok: false,
      reason: "session_full",
    });
    expect(tx.participant.create).not.toHaveBeenCalled();
  });

  it("rechecks ended status under the lock", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: "s1", status: "ended" }]),
      participant: { count: vi.fn(), create: vi.fn() },
    };
    pm.$transaction.mockImplementation((callback: TransactionCallback) =>
      transactionResult(callback(tx)),
    );

    await expect(admitParticipant("s1", "Alice", "token")).resolves.toEqual({
      ok: false,
      reason: "session_not_found",
    });
    expect(tx.participant.count).not.toHaveBeenCalled();
    expect(tx.participant.create).not.toHaveBeenCalled();
  });

  it("allows exactly one of twenty concurrent admissions at 999 participants", async () => {
    let count = 999;
    let tail = Promise.resolve();
    const tx = {
      $queryRaw: vi.fn().mockImplementation(() =>
        Promise.resolve([{ id: "s1", status: "running" }]),
      ),
      participant: {
        count: vi.fn().mockImplementation(() => Promise.resolve(count)),
        create: vi.fn().mockImplementation(() => {
          count += 1;
          return Promise.resolve({ id: `p${count}`, sessionId: "s1" });
        }),
      },
    };
    pm.$transaction.mockImplementation((callback: TransactionCallback) => {
      const run = tail.then(() => callback(tx));
      tail = run.then(() => undefined, () => undefined);
      return run;
    });

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        admitParticipant("s1", `Player ${index}`, `token-${index}`, 1_000),
      ),
    );

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok && result.reason === "session_full")).toHaveLength(19);
    expect(count).toBe(1_000);
    expect(tx.participant.create).toHaveBeenCalledTimes(1);
  });
});
