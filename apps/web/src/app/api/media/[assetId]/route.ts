import { prisma } from "../../../../server/db";
import { authorizeMediaRead, type MediaReadContext } from "../../../../server/media/access";
import { getMediaConfig } from "../../../../server/media/config";
import { MediaServiceError } from "../../../../server/media/lifecycle";
import { PrismaMediaAccessStore } from "../../../../server/media/prisma-access-store";
import { mediaErrorResponse } from "../../../../server/media/runtime";
import { MediaStorage } from "../../../../server/media/storage";
import { clientIpFromHeaders, getRateLimiter } from "../../../../server/rate-limit";
import { getSessionUser } from "../../../../server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  readonly params: Promise<{ readonly assetId: string }>;
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const config = getMediaConfig();
    if (!config.apiEnabled) throw new MediaServiceError("MEDIA_API_DISABLED", "Media API is disabled");
    if (!config.storagePersistent || !config.storageDir) {
      throw new MediaServiceError("MEDIA_STORAGE_UNAVAILABLE", "Persistent media storage is not configured");
    }
    const limiter = await getRateLimiter();
    const rate = await limiter.check("mediaReadIp", clientIpFromHeaders(request.headers), 120, 60_000);
    if (!rate.allowed) {
      return Response.json(
        { error: { code: "MEDIA_RATE_LIMITED", message: "Too many media requests" } },
        { status: 429 },
      );
    }
    const { assetId } = await context.params;
    const url = new URL(request.url);
    const pin = url.searchParams.get("pin");
    const slideId = url.searchParams.get("slideId");
    const sessionId = url.searchParams.get("sessionId") ?? undefined;
    const host = url.searchParams.get("host") === "1";
    const user = await getSessionUser();
    let readContext: MediaReadContext;
    if (pin || slideId) {
      if (!pin || !slideId) throw new MediaServiceError("MEDIA_INVALID_INPUT", "pin and slideId are required together");
      readContext = { kind: "sessionView", pin, sessionId, slideId };
    } else if (host) {
      if (!user || !sessionId) throw new MediaServiceError("MEDIA_INVALID_INPUT", "Host session access requires authentication and sessionId");
      readContext = { kind: "sessionHost", userId: user.id, sessionId };
    } else {
      if (!user) throw new MediaServiceError("MEDIA_NOT_FOUND", "Media not found");
      readContext = { kind: "owner", userId: user.id };
    }
    const grant = await prisma.$transaction((tx) =>
      authorizeMediaRead(new PrismaMediaAccessStore(tx), readContext, assetId),
    );
    const bytes = await new MediaStorage(config.storageDir).read(grant.storageKey);
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": grant.mime,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": grant.cacheControl,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const response = mediaErrorResponse(error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
