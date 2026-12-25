import { describe, expect, it } from "vitest";
import { MediaLibraryService } from "./service";
import type {
  MediaLibraryListInput,
  MediaLibraryRecord,
  MediaLibraryStore,
} from "./types";

const baseTime = Date.UTC(2026, 11, 25, 13, 15, 0);

function makeRecords(count: number): MediaLibraryRecord[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `media-${String(index).padStart(3, "0")}`,
    mime: index % 2 === 0 ? "image/png" : "image/jpeg",
    width: 1200 + index,
    height: 800 + index,
    createdAt: new Date(baseTime - index * 1000),
  }));
}

function captureStore(records: MediaLibraryRecord[]) {
  const calls: MediaLibraryListInput[] = [];
  const store: MediaLibraryStore = {
    list: (input) => {
      calls.push(input);
      return Promise.resolve(records);
    },
  };
  return { store, calls };
}

describe("MediaLibraryService", () => {
  it("uses the default limit, reads one extra row, and returns safe descriptors", async () => {
    const records = makeRecords(25);
    const { store, calls } = captureStore(records);
    const page = await new MediaLibraryService(store).list("owner-1");
    expect(calls).toEqual([{ ownerId: "owner-1", limit: 25, cursor: null }]);
    expect(page.items).toHaveLength(24);
    expect(page.nextCursor).not.toBeNull();
    expect(page.items[0]).toEqual({
      assetId: "media-000",
      mime: "image/png",
      width: 1200,
      height: 800,
      createdAt: new Date(baseTime).toISOString(),
    });
    expect(page.items[0]).not.toHaveProperty("storageKey");
    expect(page.items[0]).not.toHaveProperty("path");
  });

  it("uses the last returned row as the next keyset cursor", async () => {
    const records = makeRecords(3);
    const firstStore = captureStore(records);
    const first = await new MediaLibraryService(firstStore.store).list("owner-1", { limit: "2" });
    expect(first.items.map((item) => item.assetId)).toEqual(["media-000", "media-001"]);
    expect(first.nextCursor).not.toBeNull();
    const secondStore = captureStore([]);
    const second = await new MediaLibraryService(secondStore.store).list("owner-1", {
      limit: "2",
      cursor: first.nextCursor,
    });
    expect(secondStore.calls[0]).toEqual({
      ownerId: "owner-1",
      limit: 3,
      cursor: { createdAt: records[1]?.createdAt, id: "media-001" },
    });
    expect(second).toEqual({ items: [], nextCursor: null });
  });

  it("returns no cursor when the page is exactly full", async () => {
    const { store } = captureStore(makeRecords(2));
    const page = await new MediaLibraryService(store).list("owner-1", { limit: "2" });
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBeNull();
  });

  it.each(["", "0", "-1", "1.5", "abc", "49"])("rejects invalid limit %s", async (limit) => {
    const { store, calls } = captureStore([]);
    await expect(new MediaLibraryService(store).list("owner-1", { limit })).rejects.toMatchObject({
      code: "MEDIA_INVALID_INPUT",
    });
    expect(calls).toHaveLength(0);
  });

  it.each([
    "not-a-cursor!",
    Buffer.from("{}", "utf8").toString("base64url"),
    Buffer.from(JSON.stringify({ createdAt: "yesterday", id: "media-1" }), "utf8").toString("base64url"),
    Buffer.from(JSON.stringify({ createdAt: new Date(baseTime).toISOString(), id: "" }), "utf8").toString("base64url"),
  ])("rejects an invalid cursor before querying", async (cursor) => {
    const { store, calls } = captureStore([]);
    await expect(new MediaLibraryService(store).list("owner-1", { cursor })).rejects.toMatchObject({
      code: "MEDIA_INVALID_INPUT",
    });
    expect(calls).toHaveLength(0);
  });

  it("does not duplicate or lose older rows when a newer import arrives between pages", async () => {
    const rows = makeRecords(6);
    const store: MediaLibraryStore = {
      list: ({ limit, cursor }) => {
        const filtered = rows
          .filter((row) => !cursor ||
            row.createdAt < cursor.createdAt ||
            (row.createdAt.getTime() === cursor.createdAt.getTime() && row.id < cursor.id))
          .sort((left, right) =>
            right.createdAt.getTime() - left.createdAt.getTime() || right.id.localeCompare(left.id))
          .slice(0, limit);
        return Promise.resolve(filtered);
      },
    };
    const service = new MediaLibraryService(store);
    const first = await service.list("owner-1", { limit: "2" });
    rows.unshift({
      id: "media-new",
      mime: "image/png",
      width: 100,
      height: 100,
      createdAt: new Date(baseTime + 10_000),
    });
    const second = await service.list("owner-1", { limit: "2", cursor: first.nextCursor });
    expect(first.items.map((item) => item.assetId)).toEqual(["media-000", "media-001"]);
    expect(second.items.map((item) => item.assetId)).toEqual(["media-002", "media-003"]);
    const ids = [...first.items, ...second.items].map((item) => item.assetId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
