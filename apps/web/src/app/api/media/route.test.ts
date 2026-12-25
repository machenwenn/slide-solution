import { afterEach, describe, expect, it } from "vitest";
import { GET as getAsset, HEAD as headAsset } from "./[assetId]/route";
import {
  GET as getCollection,
  HEAD as headCollection,
  OPTIONS as optionsCollection,
  POST,
} from "./route";

const original = {
  api: process.env.MEDIA_API_ENABLED,
  persistent: process.env.MEDIA_STORAGE_PERSISTENT,
  directory: process.env.MEDIA_STORAGE_DIR,
};

afterEach(() => {
  if (original.api === undefined) delete process.env.MEDIA_API_ENABLED;
  else process.env.MEDIA_API_ENABLED = original.api;
  if (original.persistent === undefined) delete process.env.MEDIA_STORAGE_PERSISTENT;
  else process.env.MEDIA_STORAGE_PERSISTENT = original.persistent;
  if (original.directory === undefined) delete process.env.MEDIA_STORAGE_DIR;
  else process.env.MEDIA_STORAGE_DIR = original.directory;
});

describe("media activation", () => {
  it("is disabled by default", async () => {
    delete process.env.MEDIA_API_ENABLED;
    const response = await POST(new Request("http://localhost/api/media", { method: "POST" }));
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: "MEDIA_API_DISABLED" } });
  });

  it("refuses activation without an attested persistent volume", async () => {
    process.env.MEDIA_API_ENABLED = "true";
    process.env.MEDIA_STORAGE_PERSISTENT = "false";
    process.env.MEDIA_STORAGE_DIR = "/tmp/media";
    const response = await POST(new Request("http://localhost/api/media", { method: "POST" }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: "MEDIA_STORAGE_UNAVAILABLE" } });
  });

  it("keeps media reading disabled by default", async () => {
    delete process.env.MEDIA_API_ENABLED;
    const response = await getAsset(new Request("http://localhost/api/media/media-1"), {
      params: Promise.resolve({ assetId: "media-1" }),
    });
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const head = await headAsset(new Request("http://localhost/api/media/media-1", { method: "HEAD" }), {
      params: Promise.resolve({ assetId: "media-1" }),
    });
    expect(head.status).toBe(404);
    expect(head.headers.get("cache-control")).toBe("no-store");
  });
});

describe("media collection methods", () => {
  it("preserves disabled-module behavior for GET, HEAD, and OPTIONS", async () => {
    delete process.env.MEDIA_API_ENABLED;
    const response = getCollection();
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: "MEDIA_API_DISABLED" } });
    const head = headCollection();
    expect(head.status).toBe(404);
    expect(await head.text()).toBe("");
    const options = optionsCollection();
    expect(options.status).toBe(404);
    expect(await options.json()).toMatchObject({ error: { code: "MEDIA_API_DISABLED" } });
  });

  it("preserves storage-configuration errors", async () => {
    process.env.MEDIA_API_ENABLED = "true";
    process.env.MEDIA_STORAGE_PERSISTENT = "false";
    process.env.MEDIA_STORAGE_DIR = "/tmp/media";
    const response = getCollection();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: { code: "MEDIA_STORAGE_UNAVAILABLE" } });
    const head = headCollection();
    expect(head.status).toBe(503);
    expect(await head.text()).toBe("");
    expect(optionsCollection().status).toBe(503);
  });

  it("returns a coherent 405 and Allow without a HEAD body", async () => {
    process.env.MEDIA_API_ENABLED = "true";
    process.env.MEDIA_STORAGE_PERSISTENT = "true";
    process.env.MEDIA_STORAGE_DIR = "/tmp/media";
    const response = getCollection();
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST, OPTIONS");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: {
        code: "METHOD_NOT_ALLOWED",
        message: "Use POST /api/media to import an image",
      },
    });

    const head = headCollection();
    expect(head.status).toBe(405);
    expect(head.headers.get("allow")).toBe("POST, OPTIONS");
    expect(await head.text()).toBe("");
    const options = optionsCollection();
    expect(options.status).toBe(204);
    expect(options.headers.get("allow")).toBe("POST, OPTIONS");
    expect(await options.text()).toBe("");
  });
});
