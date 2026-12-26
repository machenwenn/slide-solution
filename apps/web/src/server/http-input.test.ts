import { describe, expect, it } from "vitest";
import { INPUT_TRANSPORT_MAX_BYTES, INPUT_URL_MAX_LENGTH } from "@slide-solution/shared";
import { boundTrpcRequest } from "./http-input";

function chunkedRequest(chunks: Uint8Array[]): Request {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Request("http://localhost/api/trpc/test", {
    method: "POST",
    body,
    duplex: "half",
  } as RequestInit);
}

describe("boundTrpcRequest", () => {
  it("accepts exactly 64 KiB and rejects one additional byte without Content-Length", async () => {
    const exact = await boundTrpcRequest(chunkedRequest([new Uint8Array(INPUT_TRANSPORT_MAX_BYTES)]));
    expect(exact).toBeInstanceOf(Request);
    if (exact instanceof Request) {
      expect((await exact.arrayBuffer()).byteLength).toBe(INPUT_TRANSPORT_MAX_BYTES);
    }

    const oversized = await boundTrpcRequest(chunkedRequest([
      new Uint8Array(INPUT_TRANSPORT_MAX_BYTES),
      new Uint8Array(1),
    ]));
    expect(oversized).toBeInstanceOf(Response);
    expect((oversized as Response).status).toBe(413);
  });

  it("rejects an invalid declared length", async () => {
    const request = new Request("http://localhost/api/trpc/test", {
      method: "POST",
      headers: { "content-length": "-1" },
      body: "x",
    });
    const result = await boundTrpcRequest(request);
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(400);
  });

  it("rejects an overlong URL before reading a body", async () => {
    const request = new Request(`http://localhost/${"x".repeat(INPUT_URL_MAX_LENGTH)}`, {
      method: "POST",
      body: "x",
    });
    const result = await boundTrpcRequest(request);
    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(414);
  });
});
