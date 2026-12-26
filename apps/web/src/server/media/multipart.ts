import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import Busboy from "busboy";
import { MediaServiceError } from "./lifecycle";

export interface ParsedMediaMultipart {
  readonly deckId: string;
  readonly operationKey: string;
  readonly data: Buffer;
}

function invalidInput(): MediaServiceError {
  return new MediaServiceError("MEDIA_INVALID_INPUT", "Invalid multipart form data");
}

const MAX_PART_HEADERS = 20;
const MAX_PART_HEADER_BYTES = 64 * 1024;

function createMultipartHeaderGuard(contentType: string): (chunk: Buffer) => void {
  const match = /(?:^|;)\s*boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const boundary = match?.[1] ?? match?.[2];
  if (!boundary) throw invalidInput();
  const firstBoundary = Buffer.from(`--${boundary}`);
  const nextBoundary = Buffer.from(`\r\n--${boundary}`);
  let state: "start" | "after-boundary" | "headers" | "body" | "done" = "start";
  let window: Buffer = Buffer.alloc(0);
  let headers: Buffer = Buffer.alloc(0);
  let headerCount = 0;
  let headerBytes = 0;

  return (chunk: Buffer) => {
    let data = chunk;
    while (data.length > 0 && state !== "done") {
      if (state === "start" || state === "body") {
        const delimiter = state === "start" ? firstBoundary : nextBoundary;
        const combined = window.length > 0 ? Buffer.concat([window, data]) : data;
        const index = combined.indexOf(delimiter);
        if (index === -1) {
          window = combined.subarray(Math.max(0, combined.length - delimiter.length + 1));
          return;
        }
        window = Buffer.alloc(0);
        data = combined.subarray(index + delimiter.length);
        state = "after-boundary";
        continue;
      }
      if (state === "after-boundary") {
        const combined = window.length > 0 ? Buffer.concat([window, data]) : data;
        if (combined.length < 2) {
          window = combined;
          return;
        }
        const marker = combined.subarray(0, 2).toString("ascii");
        if (marker === "--") {
          state = "done";
          window = Buffer.alloc(0);
          return;
        }
        if (marker !== "\r\n") throw invalidInput();
        state = "headers";
        headerCount = 0;
        headerBytes = 0;
        headers = Buffer.alloc(0);
        window = Buffer.alloc(0);
        data = combined.subarray(2);
        continue;
      }
      const combined = headers.length > 0 ? Buffer.concat([headers, data]) : data;
      const end = combined.indexOf("\r\n");
      if (end === -1) {
        headers = combined;
        if (headers.length > MAX_PART_HEADER_BYTES) throw invalidInput();
        return;
      }
      const line = combined.subarray(0, end);
      const remainder = combined.subarray(end + 2);
      headers = Buffer.alloc(0);
      data = remainder;
      if (line.length === 0) {
        state = "body";
        window = Buffer.alloc(0);
        continue;
      }
      headerCount += 1;
      headerBytes += line.length + 2;
      if (headerCount > MAX_PART_HEADERS || headerBytes > MAX_PART_HEADER_BYTES) {
        throw invalidInput();
      }
    }
  };
}

export async function parseMediaMultipart(
  request: Request,
  maxInputBytes: number,
  maxMultipartBytes: number,
): Promise<ParsedMediaMultipart> {
  const contentType = request.headers.get("content-type");
  if (!contentType?.startsWith("multipart/form-data") || !request.body) {
    throw invalidInput();
  }
  let parser: ReturnType<typeof Busboy>;
  try {
    parser = Busboy({
      headers: { "content-type": contentType },
      limits: {
        fieldNameSize: 33,
        fieldSize: 129,
        fields: 3,
        headerPairs: MAX_PART_HEADERS,
        fileSize: maxInputBytes + 1,
        files: 2,
        parts: 4,
      },
      defParamCharset: "utf8",
    });
  } catch {
    throw invalidInput();
  }
  const guardHeaderCount = createMultipartHeaderGuard(contentType);

  let deckId: string | undefined;
  let operationKey: string | undefined;
  let fileSeen = false;
  let fileBytes = 0;
  let invalid = false;
  let tooLarge = false;
  const chunks: Buffer[] = [];

  parser.on("field", (name, value, info) => {
    if (
      info.nameTruncated ||
      info.valueTruncated ||
      Buffer.byteLength(name, "utf8") > 32 ||
      Buffer.byteLength(value, "utf8") > 128
    ) {
      invalid = true;
      return;
    }
    if (name === "deckId" && deckId === undefined) deckId = value;
    else if (name === "operationKey" && operationKey === undefined) operationKey = value;
    else invalid = true;
  });
  parser.on("file", (name, stream) => {
    if (name !== "file" || fileSeen) {
      invalid = true;
      stream.resume();
      return;
    }
    fileSeen = true;
    stream.on("limit", () => {
      tooLarge = true;
    });
    stream.on("data", (chunk: Buffer) => {
      fileBytes += chunk.byteLength;
      if (fileBytes > maxInputBytes) tooLarge = true;
      chunks.push(chunk);
    });
  });
  parser.on("filesLimit", () => {
    invalid = true;
  });
  parser.on("fieldsLimit", () => {
    invalid = true;
  });
  parser.on("partsLimit", () => {
    invalid = true;
  });

  const reader = request.body.getReader();
  const source = Readable.from((async function* () {
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value);
      total += buffer.byteLength;
      if (total > maxMultipartBytes) {
        throw new MediaServiceError(
          "MEDIA_TOO_LARGE",
          "The multipart request exceeds the size limit",
        );
      }
      guardHeaderCount(buffer);
      yield buffer;
    }
  })());
  source.on("error", (error) => parser.destroy(error));
  const completion = finished(parser);
  source.pipe(parser);
  try {
    await completion;
  } catch (error) {
    source.destroy();
    await reader.cancel().catch(() => undefined);
    if (error instanceof MediaServiceError) throw error;
    throw invalidInput();
  }
  if (tooLarge) {
    throw new MediaServiceError("MEDIA_TOO_LARGE", "The uploaded file exceeds the size limit");
  }
  if (invalid || !deckId || !operationKey || !fileSeen) throw invalidInput();
  return { deckId, operationKey, data: Buffer.concat(chunks) };
}
