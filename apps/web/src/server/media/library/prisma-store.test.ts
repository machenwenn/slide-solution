import type { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { PrismaMediaLibraryStore } from "./prisma-store";

type Database = ConstructorParameters<typeof PrismaMediaLibraryStore>[0];

function captureQuery() {
  let query: Prisma.MediaFindManyArgs | undefined;
  const findMany = (args: Prisma.MediaFindManyArgs) => {
    query = args;
    return Promise.resolve([]);
  };
  const store = new PrismaMediaLibraryStore({ media: { findMany } } as unknown as Database);
  return { store, query: () => query };
}

describe("PrismaMediaLibraryStore", () => {
  it("filters ownership and readiness in PostgreSQL without deck provenance", async () => {
    const { store, query } = captureQuery();
    await store.list({ ownerId: "owner-1", limit: 25, cursor: null });
    expect(query()?.where).toMatchObject({
      ownerId: "owner-1",
      state: "ready",
      AND: [{ storageKey: { not: null } }, { storageKey: { not: "" } }],
      width: { gt: 0 },
      height: { gt: 0 },
      size: { gt: 0 },
      mime: { in: ["image/jpeg", "image/png", "image/webp", "image/gif"] },
    });
    expect(query()?.where).not.toHaveProperty("ownerDeckId");
    expect(query()?.orderBy).toEqual([{ createdAt: "desc" }, { id: "desc" }]);
    expect(query()?.take).toBe(25);
    expect(query()?.select).toEqual({
      id: true,
      mime: true,
      width: true,
      height: true,
      createdAt: true,
    });
  });

  it("reapplies ownership and the composite keyset filter on every page", async () => {
    const { store, query } = captureQuery();
    const createdAt = new Date("2026-12-25T13:15:00.000Z");
    await store.list({
      ownerId: "owner-1",
      limit: 25,
      cursor: { createdAt, id: "media-2" },
    });
    expect(query()?.where).toMatchObject({
      ownerId: "owner-1",
      OR: [
        { createdAt: { lt: createdAt } },
        { createdAt, id: { lt: "media-2" } },
      ],
    });
  });
});
