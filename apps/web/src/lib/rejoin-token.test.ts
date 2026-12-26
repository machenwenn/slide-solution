import { describe, expect, it } from "vitest";
import { clearRejoinTokenIfCurrent, storeRotatedRejoinToken, type RejoinTokenStorage } from "./rejoin-token";

function storageWith(value: string | null): RejoinTokenStorage & { value: string | null } {
  return {
    value,
    getItem() { return this.value; },
    setItem(_key, next) { this.value = next; },
    removeItem() { this.value = null; },
  };
}

describe("cross-tab reconnect token updates", () => {
  it("stores a rotation when no newer token has arrived", () => {
    const storage = storageWith("old");
    storeRotatedRejoinToken(storage, "key", "old", "new");
    expect(storage.value).toBe("new");
  });

  it("does not let a late success overwrite a newer rotation", () => {
    const storage = storageWith("newest");
    storeRotatedRejoinToken(storage, "key", "old", "stale");
    expect(storage.value).toBe("newest");
  });

  it("does not let a late failure erase a newer rotation", () => {
    const storage = storageWith("newest");
    clearRejoinTokenIfCurrent(storage, "key", "old");
    expect(storage.value).toBe("newest");
  });

  it("clears the rejected token when it is still current", () => {
    const storage = storageWith("old");
    clearRejoinTokenIfCurrent(storage, "key", "old");
    expect(storage.value).toBeNull();
  });
});
