import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaServiceError } from "../../../../server/media/lifecycle";
import type { MediaLibraryPage } from "../../../../server/media/library/types";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  getSessionUser: vi.fn(),
  check: vi.fn(),
  listMediaLibrary: vi.fn(),
}));

vi.mock("../../../../server/session", () => ({
  getSessionUser: mocks.getSessionUser,
}));

vi.mock("../../../../server/rate-limit", () => ({
  getRateLimiter: () => Promise.resolve({ check: mocks.check }),
  clientIpFromHeaders: () => "127.0.0.1",
}));

vi.mock("../../../../server/media/library/runtime", () => ({
  listMediaLibrary: mocks.listMediaLibrary,
}));

const original = {
  api: process.env.MEDIA_API_ENABLED,
  persistent: process.env.MEDIA_STORAGE_PERSISTENT,
  directory: process.env.MEDIA_STORAGE_DIR,
};

const page: MediaLibraryPage = {
  items: [{
    assetId: "media-1",
    mime: "image/png",
    width: 1200,
    height: 800,
    createdAt: "2026-12-25T13:15:00.000Z",
  }],
  nextCursor: null,
};

beforeEach(() => {
  process.env.MEDIA_API_ENABLED = "true";
  process.env.MEDIA_STORAGE_PERSISTENT = "true";
  process.env.MEDIA_STORAGE_DIR = "/tmp/media-library-test";
  mocks.getSessionUser.mockReset().mockResolvedValue({ id: "owner-1" });
  mocks.check.mockReset().mockResolvedValue({ allowed: true });
  mocks.listMediaLibrary.mockReset().mockResolvedValue(page);
});

afterEach(() => {
  if (original.api === undefined) delete process.env.MEDIA_API_ENABLED;
  else process.env.MEDIA_API_ENABLED = original.api;
  if (original.persistent === undefined) delete process.env.MEDIA_STORAGE_PERSISTENT;
  else process.env.MEDIA_STORAGE_PERSISTENT = original.persistent;
  if (original.directory === undefined) delete process.env.MEDIA_STORAGE_DIR;
  else process.env.MEDIA_STORAGE_DIR = original.directory;
});

describe("GET /api/media/library", () => {
  it("is disabled by default and never caches the response", async () => {
    delete process.env.MEDIA_API_ENABLED;
    const response = await GET(new Request("http://localhost/api/media/library"));
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toMatchObject({ error: { code: "MEDIA_API_DISABLED" } });
    expect(mocks.listMediaLibrary).not.toHaveBeenCalled();
  });

  it("requires attested persistent storage", async () => {
    process.env.MEDIA_STORAGE_PERSISTENT = "false";
    const response = await GET(new Request("http://localhost/api/media/library"));
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("enforces the per-user read budget after authentication", async () => {
    mocks.check.mockResolvedValue({ allowed: false });
    const response = await GET(new Request("http://localhost/api/media/library"));
    expect(response.status).toBe(429);
    expect(mocks.check).toHaveBeenCalledWith("mediaReadOwner", "owner-1", 600, 60_000);
    expect(mocks.listMediaLibrary).not.toHaveBeenCalled();
  });

  it("refuses an anonymous list request before any rate check", async () => {
    mocks.getSessionUser.mockResolvedValue(null);
    const response = await GET(new Request("http://localhost/api/media/library"));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(mocks.listMediaLibrary).not.toHaveBeenCalled();
    expect(mocks.check).not.toHaveBeenCalled();
  });

  it("derives ownership only from the session and ignores a client ownerId", async () => {
    const response = await GET(new Request(
      "http://localhost/api/media/library?limit=24&cursor=cursor-1&ownerId=another-user",
    ));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(mocks.listMediaLibrary).toHaveBeenCalledWith("owner-1", {
      limit: "24",
      cursor: "cursor-1",
    });
    expect(await response.json()).toEqual(page);
  });

  it("maps cursor validation failures to a private 400 response", async () => {
    mocks.listMediaLibrary.mockRejectedValue(
      new MediaServiceError("MEDIA_INVALID_INPUT", "The library cursor is invalid"),
    );
    const response = await GET(new Request("http://localhost/api/media/library?cursor=bad"));
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toMatchObject({ error: { code: "MEDIA_INVALID_INPUT" } });
  });
});
