import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MediaStorage } from "./storage";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function storage() {
  const directory = await mkdtemp(join(tmpdir(), "slide-media-"));
  directories.push(directory);
  return new MediaStorage(directory);
}

describe("MediaStorage", () => {
  it("writes complete files atomically without overwriting an existing key", async () => {
    const store = await storage();
    const key = store.createKey();
    await store.writeAtomic(key, Buffer.from("first"));
    expect(await store.read(key)).toEqual(Buffer.from("first"));
    await expect(store.writeAtomic(key, Buffer.from("second"))).rejects.toMatchObject({
      code: "MEDIA_STORAGE_CONFLICT",
    });
    expect(await store.read(key)).toEqual(Buffer.from("first"));
    expect((await store.inventory()).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("rejects traversal and cleans up after removal", async () => {
    const store = await storage();
    await expect(store.writeAtomic("../secret", Buffer.from("x"))).rejects.toThrow();
    const key = store.createKey();
    await store.writeAtomic(key, Buffer.from("x"));
    await store.remove(key);
    await expect(store.read(key)).rejects.toMatchObject({ code: "MEDIA_NOT_FOUND" });
    expect(await readFile(join(store.root, key)).catch(() => null)).toBeNull();
  });
});
