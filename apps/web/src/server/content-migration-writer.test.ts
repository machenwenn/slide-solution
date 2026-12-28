import { describe, expect, it, vi } from "vitest";
import { runContentMigrationTransaction } from "./content-migration-writer";

describe("content migration transaction retry", () => {
  it("returns the first successful result without retrying", async () => {
    const operation = vi.fn().mockResolvedValue("committed");
    await expect(runContentMigrationTransaction(operation)).resolves.toBe("committed");
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: "Prisma write conflict", error: { code: "P2034" } },
    { name: "serialization SQLSTATE", error: { code: "40001" } },
    { name: "deadlock SQLSTATE", error: { code: "40P01" } },
    {
      name: "raw query serialization metadata",
      error: {
        code: "P2010",
        meta: { driverAdapterError: { cause: { originalCode: "40001" } } },
      },
    },
    {
      name: "raw query deadlock metadata",
      error: {
        code: "P2010",
        meta: { driverAdapterError: { cause: { originalCode: "40P01" } } },
      },
    },
  ])("retries $name and returns the committed result", async ({ error }) => {
    const operation = vi.fn()
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce("committed");
    await expect(runContentMigrationTransaction(operation)).resolves.toBe("committed");
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it("bounds repeated transaction conflicts to three attempts", async () => {
    const conflict = {
      code: "P2010",
      meta: { driverAdapterError: { cause: { originalCode: "40001" } } },
    };
    const operation = vi.fn().mockRejectedValue(conflict);
    await expect(runContentMigrationTransaction(operation)).rejects.toBe(conflict);
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it.each([
    new Error("synthetic relation failure"),
    { code: "P2002" },
    { code: "P0001" },
    {
      code: "P2010",
      meta: { driverAdapterError: { cause: { originalCode: "P0001" } } },
    },
    { code: 40001 },
    null,
  ])("does not retry a non-transaction-conflict error", async (error) => {
    const operation = vi.fn().mockRejectedValue(error);
    await expect(runContentMigrationTransaction(operation)).rejects.toBe(error);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("preserves a later non-conflict failure after a retry", async () => {
    const failure = new Error("synthetic verification failure");
    const operation = vi.fn()
      .mockRejectedValueOnce({ code: "40001" })
      .mockRejectedValueOnce(failure);
    await expect(runContentMigrationTransaction(operation)).rejects.toBe(failure);
    expect(operation).toHaveBeenCalledTimes(2);
  });
});
