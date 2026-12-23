import { getMediaConfig } from "../../../server/media/config";
import { mediaErrorResponse, getMediaImportService } from "../../../server/media/runtime";
import { MediaServiceError } from "../../../server/media/lifecycle";
import { clientIpFromHeaders, getRateLimiter } from "../../../server/rate-limit";
import { getSessionUser } from "../../../server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    const config = getMediaConfig();
    if (!config.apiEnabled) {
      throw new MediaServiceError("MEDIA_API_DISABLED", "Media API is disabled");
    }
    if (!config.storagePersistent || !config.storageDir) {
      throw new MediaServiceError("MEDIA_STORAGE_UNAVAILABLE", "Persistent media storage is not configured");
    }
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
    const contentLength = Number(request.headers.get("content-length") ?? "0");
    if (contentLength > config.maxInputBytes + 1024 * 1024) {
      throw new MediaServiceError("MEDIA_TOO_LARGE", "The multipart request exceeds the size limit");
    }
    if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) {
      throw new MediaServiceError("MEDIA_INVALID_INPUT", "Multipart form data is required");
    }
    const form = await request.formData();
    const deckId = form.get("deckId");
    const operationKey = form.get("operationKey");
    const file = form.get("file");
    if (typeof deckId !== "string" || typeof operationKey !== "string" || !(file instanceof File)) {
      throw new MediaServiceError("MEDIA_INVALID_INPUT", "deckId, operationKey, and file are required");
    }
    if (file.size > config.maxInputBytes) {
      throw new MediaServiceError("MEDIA_TOO_LARGE", "The uploaded file exceeds the size limit");
    }
    const descriptor = await getMediaImportService().importMedia({
      ownerId: user.id,
      deckId,
      operationKey,
      data: Buffer.from(await file.arrayBuffer()),
    });
    return Response.json(descriptor, { status: 201 });
  } catch (error) {
    return mediaErrorResponse(error);
  }
}
