import { getMediaConfig } from "../../../server/media/config";
import { mediaErrorResponse, getMediaImportService } from "../../../server/media/runtime";
import { MediaServiceError } from "../../../server/media/lifecycle";
import { parseMediaMultipart } from "../../../server/media/multipart";
import { clientIpFromHeaders, getRateLimiter } from "../../../server/rate-limit";
import { getSessionUser } from "../../../server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const collectionAllow = "POST, OPTIONS";

function getActivatedMediaConfig(): ReturnType<typeof getMediaConfig> {
  const config = getMediaConfig();
  if (!config.apiEnabled) {
    throw new MediaServiceError("MEDIA_API_DISABLED", "Media API is disabled");
  }
  if (!config.storagePersistent || !config.storageDir) {
    throw new MediaServiceError("MEDIA_STORAGE_UNAVAILABLE", "Persistent media storage is not configured");
  }
  return config;
}

function collectionConfigError(): Response | null {
  try {
    getActivatedMediaConfig();
    return null;
  } catch (error) {
    const response = mediaErrorResponse(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}

function methodNotAllowed(): Response {
  const response = mediaErrorResponse(
    new MediaServiceError("METHOD_NOT_ALLOWED", "Use POST /api/media to import an image"),
  );
  response.headers.set("Allow", collectionAllow);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function POST(request: Request): Promise<Response> {
  try {
    const config = getActivatedMediaConfig();
    const limiter = await getRateLimiter();
    const ip = clientIpFromHeaders(request.headers);
    const ipRate = await limiter.check("mediaImportIp", ip, 60, 60_000);
    if (!ipRate.allowed) {
      return Response.json(
        { error: { code: "MEDIA_RATE_LIMITED", message: "Too many media requests" } },
        { status: 429 },
      );
    }
    const user = await getSessionUser();
    if (!user) {
      return Response.json(
        { error: { code: "MEDIA_UNAUTHORIZED", message: "Authentication required" } },
        { status: 401 },
      );
    }
    const userRate = await limiter.check(
      "mediaImportUser",
      user.id,
      config.importsPerMinute,
      60_000,
    );
    if (!userRate.allowed) {
      return Response.json(
        { error: { code: "MEDIA_RATE_LIMITED", message: "Too many media requests" } },
        { status: 429 },
      );
    }
    const maxMultipartBytes = config.maxInputBytes + 1024 * 1024;
    const rawContentLength = request.headers.get("content-length");
    if (rawContentLength !== null) {
      const contentLength = Number(rawContentLength);
      if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
        throw new MediaServiceError("MEDIA_INVALID_INPUT", "Invalid Content-Length");
      }
      if (contentLength > maxMultipartBytes) {
        throw new MediaServiceError("MEDIA_TOO_LARGE", "The multipart request exceeds the size limit");
      }
    }
    const form = await parseMediaMultipart(request, config.maxInputBytes, maxMultipartBytes);
    const descriptor = await getMediaImportService().importMedia({
      ownerId: user.id,
      deckId: form.deckId,
      operationKey: form.operationKey,
      data: form.data,
    });
    return Response.json(descriptor, { status: 201 });
  } catch (error) {
    return mediaErrorResponse(error);
  }
}

export function GET(): Response {
  return collectionConfigError() ?? methodNotAllowed();
}

export function HEAD(): Response {
  const response = GET();
  return new Response(null, { status: response.status, headers: response.headers });
}

export function OPTIONS(): Response {
  const error = collectionConfigError();
  if (error) return error;
  return new Response(null, {
    status: 204,
    headers: { Allow: collectionAllow, "Cache-Control": "no-store" },
  });
}
