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
        fileSize: maxInputBytes + 1,
        files: 2,
        parts: 4,
      },
      defParamCharset: "utf8",
    });
  } catch {
    throw invalidInput();
  }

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
