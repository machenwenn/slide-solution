import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as MediaAccessModule from "../../../../server/media/access";
import type * as MediaRuntimeModule from "../../../../server/media/runtime";
import { MediaServiceError } from "../../../../server/media/lifecycle";
import { GET, HEAD } from "./route";

const mocks = vi.hoisted(() => ({
  getSessionUser: vi.fn(),
  check: vi.fn(),
  authorize: vi.fn(),
  readDerivative: vi.fn(),
  readOriginal: vi.fn(),
}));

vi.mock("../../../../server/session", () => ({
  getSessionUser: mocks.getSessionUser,
}));

vi.mock("../../../../server/rate-limit", () => ({
  getRateLimiter: () => Promise.resolve({ check: mocks.check }),
  clientIpFromHeaders: () => "127.0.0.1",
}));

vi.mock("../../../../server/db", () => ({
  prisma: { $transaction: (callback: (tx: unknown) => unknown) => callback({}) },
}));

vi.mock("../../../../server/media/access", async (importOriginal) => {
  const actual = await importOriginal<typeof MediaAccessModule>();
  return { ...actual, authorizeMediaRead: mocks.authorize };
});

vi.mock("../../../../server/media/runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof MediaRuntimeModule>();
  return {
    ...actual,
    getMediaDerivativeService: () => ({ read: mocks.readDerivative }),
  };
});

vi.mock("../../../../server/media/storage", () => ({
  MediaStorage: class {
    read = mocks.readOriginal;
  },
}));

const original = {
  api: process.env.MEDIA_API_ENABLED,
  persistent: process.env.MEDIA_STORAGE_PERSISTENT,
  directory: process.env.MEDIA_STORAGE_DIR,
};

const grant: MediaAccessModule.MediaReadGrant = {
  descriptor: { assetId: "media-1", width: 640, height: 320, mime: "image/gif" },
  storageKey: "opaque-key",
  mime: "image/gif",
  size: 1000,
  cacheControl: "private, max-age=3600, immutable",
};

beforeEach(() => {
  process.env.MEDIA_API_ENABLED = "true";
  process.env.MEDIA_STORAGE_PERSISTENT = "true";
  process.env.MEDIA_STORAGE_DIR = "/tmp/media-route-test";
  mocks.getSessionUser.mockReset().mockResolvedValue({ id: "owner-1" });
  mocks.check.mockReset().mockResolvedValue({ allowed: true });
  mocks.authorize.mockReset().mockResolvedValue(grant);
  mocks.readDerivative.mockReset().mockResolvedValue({
    data: Buffer.from("webp"),
    mime: "image/webp",
    width: 320,
    height: 160,
    size: 4,
  });
  mocks.readOriginal.mockReset().mockResolvedValue(Buffer.from("gif"));
});

afterEach(() => {
  if (original.api === undefined) delete process.env.MEDIA_API_ENABLED;
  else process.env.MEDIA_API_ENABLED = original.api;
  if (original.persistent === undefined) delete process.env.MEDIA_STORAGE_PERSISTENT;
  else process.env.MEDIA_STORAGE_PERSISTENT = original.persistent;
  if (original.directory === undefined) delete process.env.MEDIA_STORAGE_DIR;
  else process.env.MEDIA_STORAGE_DIR = original.directory;
});

function context() {
  return { params: Promise.resolve({ assetId: "media-1" }) };
}

describe("media derivative routes", () => {
  it("authorizes before reading a thumbnail and returns its static metadata", async () => {
    const response = await GET(
      new Request("http://localhost/api/media/media-1?thumbnail=320"),
      context(),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("x-media-width")).toBe("320");
    expect(response.headers.get("x-media-height")).toBe("160");
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe("webp");
    expect(mocks.readDerivative).toHaveBeenCalledWith("opaque-key", "image/gif", {
      kind: "thumbnail",
      width: 320,
    });
    expect(mocks.authorize.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.readDerivative.mock.invocationCallOrder[0] ?? 0,
    );
    expect(mocks.readOriginal).not.toHaveBeenCalled();
  });

  it("serves HEAD for a static frame without a response body", async () => {
    const response = await HEAD(
      new Request("http://localhost/api/media/media-1?static=1", { method: "HEAD" }),
      context(),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe("4");
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(await response.arrayBuffer()).toHaveProperty("byteLength", 0);
    expect(mocks.readDerivative).toHaveBeenCalledWith("opaque-key", "image/gif", { kind: "static" });
  });

  it("rejects unsupported derivative sizes before authorization or decoding", async () => {
    const response = await GET(
      new Request("http://localhost/api/media/media-1?thumbnail=999"),
      context(),
    );
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.authorize).not.toHaveBeenCalled();
    expect(mocks.readDerivative).not.toHaveBeenCalled();
  });

  it("does not read a derivative when media authorization fails", async () => {
    mocks.authorize.mockRejectedValue(new MediaServiceError("MEDIA_NOT_FOUND", "Media not found"));
    const response = await GET(
      new Request("http://localhost/api/media/media-1?thumbnail=320"),
      context(),
    );
    expect(response.status).toBe(404);
    expect(mocks.readDerivative).not.toHaveBeenCalled();
  });

  it("keeps the original GIF GET contract unchanged", async () => {
    const response = await GET(new Request("http://localhost/api/media/media-1"), context());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/gif");
    expect(response.headers.get("x-media-width")).toBe("640");
    expect(response.headers.get("x-media-height")).toBe("320");
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe("gif");
    expect(mocks.readOriginal).toHaveBeenCalledWith("opaque-key");
    expect(mocks.readDerivative).not.toHaveBeenCalled();
  });
});
