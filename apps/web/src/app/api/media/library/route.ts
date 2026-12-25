import { getMediaConfig } from "../../../../server/media/config";
import { listMediaLibrary } from "../../../../server/media/library/runtime";
import { MediaServiceError } from "../../../../server/media/lifecycle";
import { mediaErrorResponse } from "../../../../server/media/runtime";
import { clientIpFromHeaders, getRateLimiter } from "../../../../server/rate-limit";
import { getSessionUser } from "../../../../server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cacheControl = "private, no-store, max-age=0";

function privateResponse(response: Response): Response {
  response.headers.set("Cache-Control", cacheControl);
  return response;
}

function errorResponse(code: string, message: string, status: number): Response {
  return Response.json(
    { error: { code, message } },
    { status, headers: { "Cache-Control": cacheControl } },
  );
}

export async function GET(request: Request): Promise<Response> {
  try {
    const config = getMediaConfig();
    if (!config.apiEnabled) {
      throw new MediaServiceError("MEDIA_API_DISABLED", "Media API is disabled");
    }
    if (!config.storagePersistent || !config.storageDir) {
      throw new MediaServiceError("MEDIA_STORAGE_UNAVAILABLE", "Persistent media storage is not configured");
    }
    const limiter = await getRateLimiter();
    const rate = await limiter.check(
      "mediaReadIp",
      clientIpFromHeaders(request.headers),
      120,
      60_000,
    );
    if (!rate.allowed) {
      return errorResponse("MEDIA_RATE_LIMITED", "Too many media requests", 429);
    }
    const user = await getSessionUser();
    if (!user) {
      return errorResponse("MEDIA_UNAUTHORIZED", "Authentication required", 401);
    }
    const url = new URL(request.url);
    const page = await listMediaLibrary(user.id, {
      limit: url.searchParams.get("limit"),
      cursor: url.searchParams.get("cursor"),
    });
    return Response.json(page, { headers: { "Cache-Control": cacheControl } });
  } catch (error) {
    return privateResponse(mediaErrorResponse(error));
  }
}
