import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { authorizeMediaRead, type MediaAccessStore, type MediaReadContext } from "./access";
import type { MediaRecord } from "./lifecycle";

const media: MediaRecord = {
  id: "media-1",
  ownerId: "owner",
  storageKey: "opaque-key",
  width: 1920,
  height: 1080,
  mime: "image/png",
  size: 100,
  state: "ready",
};

function store(record: MediaRecord | null): MediaAccessStore {
  return {
    findOwnerMedia: (userId) => Promise.resolve(userId === "owner" ? record : null),
    findHostSessionMedia: (userId, sessionId) =>
      Promise.resolve(userId === "owner" && sessionId === "session-1" ? record : null),
    findPublicSessionMedia: (pin, sessionId, slideId) =>
      Promise.resolve(pin === "123456" && sessionId !== "session-2" && slideId === "slide-1" ? record : null),
  };
}

async function expectDenied(context: MediaReadContext) {
  await expect(authorizeMediaRead(store(null), context, "media-1")).rejects.toMatchObject({
    code: "MEDIA_NOT_FOUND",
  });
}

describe("media read authorization", () => {
  it("allows the owner and returns no path or notes", async () => {
    const grant = await authorizeMediaRead(store(media), { kind: "owner", userId: "owner" }, "media-1");
    expect(grant).toEqual({
      descriptor: { assetId: "media-1", width: 1920, height: 1080, mime: "image/png" },
      storageKey: "opaque-key",
      mime: "image/png",
      size: 100,
      cacheControl: "private, max-age=3600, immutable",
    });
    expect(grant).not.toHaveProperty("path");
    expect(grant).not.toHaveProperty("speakerNotes");
  });

  it("rejects another account", async () => {
    await expectDenied({ kind: "owner", userId: "other" });
  });

  it("scopes historical host access to the exact owned session", async () => {
    const context: MediaReadContext = { kind: "sessionHost", userId: "owner", sessionId: "session-1" };
    expect((await authorizeMediaRead(store(media), context, "media-1")).descriptor.assetId).toBe("media-1");
    await expectDenied({ ...context, sessionId: "session-2" });
    await expectDenied({ ...context, userId: "other" });
  });

  it("requires the authorized public slide and rejects a reused PIN session", async () => {
    const context: MediaReadContext = { kind: "sessionView", pin: "123456", slideId: "slide-1" };
    expect((await authorizeMediaRead(store(media), context, "media-1")).descriptor.assetId).toBe("media-1");
    await expectDenied({ ...context, slideId: "slide-2" });
    await expectDenied({ ...context, sessionId: "session-2" });
  });

  it("checks current phase and slide in the production query", () => {
    const sql = readFileSync(new URL("./prisma-access-store.ts", import.meta.url), "utf8");
    expect(sql).toContain("g.\"currentSlideIndex\" = ss.position");
    expect(sql).toContain("g.phase IN ('show', 'locked', 'reveal')");
    expect(sql).toContain("g.\"hostId\" = ${userId}");
    expect(sql).toContain("\"SessionSlideMediaReference\" r");
    expect(sql).toContain("ss.\"sessionId\" = r.\"sessionId\" AND ss.id = r.\"slideId\"");
    expect(sql.match(/UNION/g)).toHaveLength(2);
    expect(sql).not.toContain("speakerNotes");
  });
});
