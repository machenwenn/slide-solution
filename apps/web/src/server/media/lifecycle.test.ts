import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  getOwnedMediaDescriptors,
  MediaServiceError,
  toMediaDescriptor,
  toOwnedMediaDescriptors,
} from "./lifecycle";

const migration = readFileSync(
  new URL(
    "../../../../../prisma/migrations/20261223040000_media_ownership_and_session_retention/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
const graphicMediaMigration = readFileSync(
  new URL(
    "../../../../../prisma/migrations/20261226190000_graphic_v2_media_references/migration.sql",
    import.meta.url,
  ),
  "utf8",
);

function expectMediaCode(action: () => unknown, code: string): void {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(MediaServiceError);
    expect(error).toMatchObject({ code });
    return;
  }
  throw new Error(`Expected media error ${code}`);
}

describe("media ownership migration", () => {
  it("keeps additive compatibility fields and backfills independent owners", () => {
    expect(migration).toContain('ADD COLUMN "ownerId" TEXT');
    expect(migration).toContain('ADD COLUMN "storageKey" TEXT');
    expect(migration).toContain('SET "ownerId" = d."ownerId"');
    expect(migration).toContain('ALTER COLUMN "ownerDeckId" DROP NOT NULL');
    expect(migration).not.toContain("DROP COLUMN");
  });

  it("removes deck cascade and protects session media references", () => {
    expect(migration).toMatch(
      /"Media_ownerDeckId_fkey"[\s\S]*?ON DELETE SET NULL/,
    );
    expect(migration).toMatch(
      /"SessionSlide_mediaId_fkey"[\s\S]*?ON DELETE RESTRICT/,
    );
  });

  it("preserves slide data, notes, titles, and orphaned historical references", () => {
    expect(migration).toContain('s.data, s."timerSeconds", s."imageId", m.id, s."speakerNotes"');
    expect(migration).toContain('LEFT JOIN "Media" m ON m.id = s."imageId"');
    expect(migration).not.toMatch(/DELETE\s+FROM\s+"(Media|SessionSlide|Slide|GameSession)"/i);
    expect(migration).toContain('NEW."imageId" IS DISTINCT FROM NEW."mediaId"');
  });

  it("makes replacement identities mandatory for content changes", () => {
    expect(migration).toContain("Media content and ownership are immutable");
    expect(migration).toContain('OR NEW."storageKey" IS DISTINCT FROM OLD."storageKey"');
    expect(migration).toContain('OR NEW."ownerId" IS DISTINCT FROM OLD."ownerId"');
  });
});

describe("graphic multi-media migration", () => {
  it("adds compound references with restricted media deletion and frozen copies", () => {
    expect(graphicMediaMigration).toContain('CREATE TABLE "SlideMediaReference"');
    expect(graphicMediaMigration).toContain('CREATE TABLE "SessionSlideMediaReference"');
    expect(graphicMediaMigration).toContain('PRIMARY KEY ("slideId", "elementId")');
    expect(graphicMediaMigration).toContain('PRIMARY KEY ("sessionId", "slideId", "elementId")');
    expect(graphicMediaMigration).toMatch(/"SlideMediaReference_mediaId_fkey"[\s\S]*?ON DELETE RESTRICT/);
    expect(graphicMediaMigration).toMatch(/"SessionSlideMediaReference_mediaId_fkey"[\s\S]*?ON DELETE RESTRICT/);
    expect(graphicMediaMigration).toContain('INSERT INTO "SessionSlideMediaReference"');
    expect(graphicMediaMigration).toContain('JOIN "Slide" s ON s.id = r."slideId"');
    expect(graphicMediaMigration).not.toMatch(/UPDATE\s+"Slide"[\s\S]*?schemaVersion/i);
    expect(graphicMediaMigration).not.toMatch(/DELETE\s+FROM\s+"(Media|SessionSlide|Slide|GameSession)"/i);
  });
});

describe("media descriptors", () => {
  const readyMedia = {
    id: "media-1",
    ownerId: "user-1",
    storageKey: "opaque-key",
    width: 1920,
    height: 1080,
    mime: "image/webp",
    size: 1024,
    state: "ready",
  };

  it("returns the common normalized descriptor", () => {
    expect(toMediaDescriptor(readyMedia)).toEqual({
      assetId: "media-1",
      width: 1920,
      height: 1080,
      mime: "image/webp",
    });
  });

  it("rejects unavailable and incomplete historical metadata", () => {
    try {
      toMediaDescriptor({ ...readyMedia, state: "processing" });
    } catch (error) {
      expect(error).toBeInstanceOf(MediaServiceError);
      if (error instanceof MediaServiceError) expect(error.code).toBe("MEDIA_NOT_READY");
      return;
    }
    throw new Error("Expected unavailable media to be rejected");
  });

  it("rejects incomplete historical metadata", () => {
    expect(() => toMediaDescriptor({ ...readyMedia, width: null })).toThrowError(
      MediaServiceError,
    );
  });

  it("validates every distinct grouped id with the single-read owner and descriptor rules", () => {
    const second = { ...readyMedia, id: "media-2" };
    const descriptors = toOwnedMediaDescriptors(
      [readyMedia, second],
      "user-1",
      ["media-1", "media-1", "media-2"],
    );
    expect([...descriptors.keys()]).toEqual(["media-1", "media-2"]);
    expect(descriptors.get("media-2")).toEqual({
      assetId: "media-2",
      width: 1920,
      height: 1080,
      mime: "image/webp",
    });
    expectMediaCode(
      () => toOwnedMediaDescriptors([readyMedia], "another-user", ["media-1"]),
      "MEDIA_NOT_FOUND",
    );
    expectMediaCode(
      () => toOwnedMediaDescriptors([readyMedia], "user-1", ["missing"]),
      "MEDIA_NOT_FOUND",
    );
    expectMediaCode(
      () => toOwnedMediaDescriptors([{ ...readyMedia, width: null }], "user-1", ["media-1"]),
      "MEDIA_INCOMPLETE",
    );
  });

  it("loads distinct media in one query and performs no query for an empty list", async () => {
    const findMany = vi.fn().mockResolvedValue([readyMedia]);
    const tx = { media: { findMany } } as unknown as Parameters<typeof getOwnedMediaDescriptors>[0];
    const descriptors = await getOwnedMediaDescriptors(tx, "user-1", ["media-1", "media-1"]);
    expect(descriptors.get("media-1")?.assetId).toBe("media-1");
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: ["media-1"] }, ownerId: "user-1" },
    }));
    await expect(getOwnedMediaDescriptors(tx, "user-1", [])).resolves.toEqual(new Map());
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it("uses one grouped key-share read when a write must exclude media deletion", async () => {
    const findMany = vi.fn();
    let sql = "";
    const queryRaw = vi.fn((strings: TemplateStringsArray) => {
      sql = strings.join(" ");
      return Promise.resolve([readyMedia]);
    });
    const tx = {
      media: { findMany },
      $queryRaw: queryRaw,
    } as unknown as Parameters<typeof getOwnedMediaDescriptors>[0];
    const descriptors = await getOwnedMediaDescriptors(
      tx,
      "user-1",
      ["media-1", "media-1"],
      { lock: "key-share" },
    );
    expect(descriptors.get("media-1")?.assetId).toBe("media-1");
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(sql).toContain("FOR KEY SHARE");
    expect(findMany).not.toHaveBeenCalled();
  });
});
