import { expect, test } from "@playwright/test";

test("media collection exposes import methods without listing media", async ({ request }) => {
  const response = await request.get("/api/media");
  expect(response.status()).toBe(405);
  expect(response.headers()["allow"]).toBe("POST, OPTIONS");
  expect(response.headers()["cache-control"]).toBe("no-store");
  expect(await response.json()).toEqual({
    error: {
      code: "METHOD_NOT_ALLOWED",
      message: "Use POST /api/media to import an image",
    },
  });

  const head = await request.head("/api/media");
  expect(head.status()).toBe(405);
  expect(head.headers()["allow"]).toBe("POST, OPTIONS");
  expect((await head.body()).byteLength).toBe(0);

  const options = await request.fetch("/api/media", { method: "OPTIONS" });
  expect(options.status()).toBe(204);
  expect(options.headers()["allow"]).toBe("POST, OPTIONS");
  expect((await options.body()).byteLength).toBe(0);
});
