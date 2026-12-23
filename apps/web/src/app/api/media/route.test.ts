import { afterEach, describe, expect, it } from "vitest";
import { POST } from "./route";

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

describe("POST /api/media activation", () => {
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
});
