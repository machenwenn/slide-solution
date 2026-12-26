import {
  INPUT_TRANSPORT_MAX_BYTES,
  INPUT_URL_MAX_LENGTH,
} from "@slide-solution/shared";

function inputError(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

export async function boundTrpcRequest(request: Request): Promise<Request | Response> {
  if (request.url.length > INPUT_URL_MAX_LENGTH) {
    return inputError(414, "URL_TOO_LONG", "The request URL is too long");
  }
  if (request.method === "GET" || request.method === "HEAD") return request;
  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    const contentLength = Number(rawContentLength);
    if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
      return inputError(400, "INVALID_INPUT", "Invalid Content-Length");
    }
    if (contentLength > INPUT_TRANSPORT_MAX_BYTES) {
      return inputError(413, "INPUT_TOO_LARGE", "The request body is too large");
    }
  }
  if (!request.body) return request;

  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
      total += chunk.byteLength;
      if (total > INPUT_TRANSPORT_MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        return inputError(413, "INPUT_TOO_LARGE", "The request body is too large");
      }
      chunks.push(chunk);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return inputError(400, "INVALID_INPUT", "The request body could not be read");
  }
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: Buffer.concat(chunks),
    signal: request.signal,
  });
}
