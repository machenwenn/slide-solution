import { describe, expect, it } from "vitest";
import { MediaServiceError } from "./lifecycle";
import { parseMediaMultipart } from "./multipart";

const boundary = "slide-boundary";
const contentType = `multipart/form-data; boundary=${boundary}`;

function requestFromChunks(chunks: Uint8Array[], type = contentType): Request {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Request("http://localhost/api/media", {
    method: "POST",
    headers: { "content-type": type },
    body,
    duplex: "half",
  } as RequestInit);
}

function formChunks(
  file: Uint8Array,
  extraField = false,
  operationKey = "operation-1",
  fileHeaders = "",
): Uint8Array[] {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [
    encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="deckId"\r\n\r\ndeck-1\r\n`),
    encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="operationKey"\r\n\r\n${operationKey}\r\n`),
  ];
  if (extraField) {
    parts.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="extra"\r\n\r\nvalue\r\n`));
  }
  parts.push(
    encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="image.png"\r\nContent-Type: image/png\r\n${fileHeaders}\r\n`),
    file,
    encoder.encode(`\r\n--${boundary}--\r\n`),
  );
  return parts;
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise;
    throw new Error("Expected multipart parsing to fail");
  } catch (error) {
    expect(error).toBeInstanceOf(MediaServiceError);
    expect((error as MediaServiceError).code).toBe(code);
  }
}

describe("parseMediaMultipart", () => {
  it("streams a valid form without a declared content length", async () => {
    const request = requestFromChunks(formChunks(Buffer.from("1234")));
    expect(request.headers.has("content-length")).toBe(false);

    await expect(parseMediaMultipart(request, 4, 1024)).resolves.toEqual({
      deckId: "deck-1",
      operationKey: "operation-1",
      data: Buffer.from("1234"),
    });
  });

  it("accepts the exact file limit and rejects one additional byte", async () => {
    await expect(parseMediaMultipart(requestFromChunks(formChunks(Buffer.from("1234"))), 4, 1024))
      .resolves.toMatchObject({ data: Buffer.from("1234") });
    await expectCode(
      parseMediaMultipart(requestFromChunks(formChunks(Buffer.from("12345"))), 4, 1024),
      "MEDIA_TOO_LARGE",
    );
  });

  it("accepts a 128-byte field and rejects 129 bytes", async () => {
    const exact = "x".repeat(128);
    await expect(parseMediaMultipart(
      requestFromChunks(formChunks(Buffer.from("1234"), false, exact)),
      4,
      1024,
    )).resolves.toMatchObject({ operationKey: exact });
    await expectCode(
      parseMediaMultipart(
        requestFromChunks(formChunks(Buffer.from("1234"), false, `${exact}x`)),
        4,
        1024,
      ),
      "MEDIA_INVALID_INPUT",
    );
  });

  it("enforces the global body bound across chunks without Content-Length", async () => {
    const chunks = formChunks(Buffer.from("1234"));
    const request = requestFromChunks(chunks);
    await expectCode(parseMediaMultipart(request, 4, 32), "MEDIA_TOO_LARGE");
  });

  it("rejects unexpected fields", async () => {
    await expectCode(
      parseMediaMultipart(requestFromChunks(formChunks(Buffer.from("1234"), true)), 4, 1024),
      "MEDIA_INVALID_INPUT",
    );
  });

  it("accepts exactly 20 part headers", async () => {
    const fileHeaders = Array.from({ length: 18 }, (_, index) => `X-Header-${index}: value\r\n`).join("");
    await expect(parseMediaMultipart(
      requestFromChunks(formChunks(Buffer.from("1234"), false, "operation-1", fileHeaders)),
      4,
      2048,
    )).resolves.toMatchObject({ data: Buffer.from("1234") });
  });

  it("rejects excessive part headers across fragmented chunks", async () => {
    const fileHeaders = Array.from({ length: 32 }, (_, index) => `X-Header-${index}: value\r\n`).join("");
    const chunks = formChunks(Buffer.from("1234"), false, "operation-1", fileHeaders).flatMap((chunk) => {
      const fragments: Uint8Array[] = [];
      for (let index = 0; index < chunk.length; index += 3) {
        fragments.push(chunk.slice(index, index + 3));
      }
      return fragments;
    });
    await expectCode(
      parseMediaMultipart(requestFromChunks(chunks), 4, 2048),
      "MEDIA_INVALID_INPUT",
    );
  });

  it("maps an abandoned request to invalid input", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`--${boundary}\r\n`));
        controller.error(new Error("aborted"));
      },
    });
    const request = new Request("http://localhost/api/media", {
      method: "POST",
      headers: { "content-type": contentType },
      body,
      duplex: "half",
    } as RequestInit);

    await expectCode(parseMediaMultipart(request, 4, 1024), "MEDIA_INVALID_INPUT");
  });
});
