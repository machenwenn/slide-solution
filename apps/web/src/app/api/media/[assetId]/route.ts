import { prisma } from "../../../../server/db";
import {
  authorizeMediaRead,
  type MediaReadContext,
  type MediaReadGrant,
} from "../../../../server/media/access";
import { getMediaConfig } from "../../../../server/media/config";
import type {
  MediaDerivative,
  MediaDerivativeOptions,
} from "../../../../server/media/derivative-service";
import { MediaServiceError } from "../../../../server/media/lifecycle";
import { PrismaMediaAccessStore } from "../../../../server/media/prisma-access-store";
import { getMediaDerivativeService, mediaErrorResponse } from "../../../../server/media/runtime";
import { MediaStorage } from "../../../../server/media/storage";
import { clientIpFromHeaders, getRateLimiter } from "../../../../server/rate-limit";
import { getSessionUser } from "../../../../server/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  readonly params: Promise<{ readonly assetId: string }>;
}

interface AuthorizedMedia {
  readonly grant: MediaReadGrant;
  readonly storageDir: string;
  readonly derivative: MediaDerivativeOptions | null;
}

function derivativeOptions(url: URL): MediaDerivativeOptions | null {
  const thumbnail = url.searchParams.get("thumbnail");
  const staticFrame = url.searchParams.get("static");
  if (thumbnail !== null && thumbnail !== "320") {
    throw new MediaServiceError("MEDIA_INVALID_INPUT", "Only 320px thumbnails are supported");
  }
  if (staticFrame !== null && staticFrame !== "1") {
    throw new MediaServiceError("MEDIA_INVALID_INPUT", "Invalid static frame request");
  }
  if (thumbnail === "320") return { kind: "thumbnail", width: 320 };
  if (staticFrame === "1") return { kind: "static" };
  return null;
}

async function authorizeRequest(
  request: Request,
  context: RouteContext,
): Promise<AuthorizedMedia | Response> {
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
      { status: 429, headers: { "Cache-Control": "no-store" } },
    );
  }
  const { assetId } = await context.params;
  const url = new URL(request.url);
  const derivative = derivativeOptions(url);
  const pin = url.searchParams.get("pin");
  const slideId = url.searchParams.get("slideId");
  const sessionId = url.searchParams.get("sessionId") ?? undefined;
  const host = url.searchParams.get("host") === "1";
  const user = await getSessionUser();
  let readContext: MediaReadContext;
  if (pin || slideId) {
    if (!pin || !slideId) {
      throw new MediaServiceError("MEDIA_INVALID_INPUT", "pin and slideId are required together");
    }
    readContext = { kind: "sessionView", pin, sessionId, slideId };
  } else if (host) {
    if (!user || !sessionId) {
      throw new MediaServiceError(
        "MEDIA_INVALID_INPUT",
        "Host session access requires authentication and sessionId",
      );
    }
    readContext = { kind: "sessionHost", userId: user.id, sessionId };
  } else {
    if (!user) throw new MediaServiceError("MEDIA_NOT_FOUND", "Media not found");
    readContext = { kind: "owner", userId: user.id };
  }
  const grant = await prisma.$transaction((tx) =>
    authorizeMediaRead(new PrismaMediaAccessStore(tx), readContext, assetId),
  );
  return { grant, storageDir: config.storageDir, derivative };
}

function responseHeaders(
  grant: MediaReadGrant,
  contentLength?: number,
  derivative?: MediaDerivative,
): Headers {
  const headers = new Headers({
    "Content-Type": derivative?.mime ?? grant.mime,
    "Cache-Control": grant.cacheControl,
    "X-Content-Type-Options": "nosniff",
    "X-Media-Width": String(derivative?.width ?? grant.descriptor.width),
    "X-Media-Height": String(derivative?.height ?? grant.descriptor.height),
  });
  if (contentLength !== undefined) headers.set("Content-Length", String(contentLength));
  return headers;
}

function errorResponse(error: unknown): Response {
  const response = mediaErrorResponse(error);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function HEAD(request: Request, context: RouteContext): Promise<Response> {
  try {
    const authorized = await authorizeRequest(request, context);
    if (authorized instanceof Response) return authorized;
    if (authorized.derivative) {
      const derivative = await getMediaDerivativeService().read(
        authorized.grant.storageKey,
        authorized.grant.mime,
        authorized.derivative,
      );
      return new Response(null, {
        headers: responseHeaders(authorized.grant, derivative.size, derivative),
      });
    }
    return new Response(null, { headers: responseHeaders(authorized.grant) });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const authorized = await authorizeRequest(request, context);
    if (authorized instanceof Response) return authorized;
    if (authorized.derivative) {
      const derivative = await getMediaDerivativeService().read(
        authorized.grant.storageKey,
        authorized.grant.mime,
        authorized.derivative,
      );
      return new Response(new Uint8Array(derivative.data), {
        headers: responseHeaders(authorized.grant, derivative.size, derivative),
      });
    }
    const bytes = await new MediaStorage(authorized.storageDir).read(authorized.grant.storageKey);
    return new Response(new Uint8Array(bytes), {
      headers: responseHeaders(authorized.grant, bytes.byteLength),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
