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

// Rate limit budgets for media reads. The flat 120 req/min/IP limit that
// applied before authorization could be exhausted by a single legitimate
// venue where 100+ participants share one NAT IP. Budgets are now
// differentiated by read context and applied AFTER authorization:
//
// - mediaReadIpBackstop: coarse per-IP ceiling that bounds the
//   authorization cost itself (database lookups). Set high enough for the
//   largest expected venue (200 participants x 4 images = 800 reads, plus
//   slide changes within the same minute) while still blunting abuse.
// - mediaReadOwner: per-user budget for authenticated owner reads (editor,
//   library). Independent of IP so a venue NAT does not throttle the host.
// - mediaReadSession: per-session budget for authorized public reads
//   (projector, players). Keyed by sessionId, not IP, so every participant
//   behind the same NAT draws from the same room budget sized for the
//   expected audience.
// - mediaReadRefused: strict per-IP budget for requests that fail
//   authorization. Prevents using the media endpoint as a free
//   authorization oracle.
export const MEDIA_READ_LIMITS = {
  ipBackstop: { limit: 1_200, windowMs: 60_000 },
  owner: { limit: 600, windowMs: 60_000 },
  session: { limit: 2_000, windowMs: 60_000 },
  refused: { limit: 30, windowMs: 60_000 },
} as const;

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

function rateLimitedResponse(retryAfterSeconds: number): Response {
  return Response.json(
    { error: { code: "MEDIA_RATE_LIMITED", message: "Too many media requests" } },
    {
      status: 429,
      headers: {
        "Cache-Control": "no-store",
        "Retry-After": String(Math.max(1, retryAfterSeconds)),
      },
    },
  );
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
  const ip = clientIpFromHeaders(request.headers);

  // Coarse per-IP backstop applied BEFORE authorization to bound the cost
  // of the authorization lookup itself. Sized for the largest expected
  // venue; not intended to throttle legitimate rooms.
  const backstop = await limiter.check(
    "mediaReadIpBackstop",
    ip,
    MEDIA_READ_LIMITS.ipBackstop.limit,
    MEDIA_READ_LIMITS.ipBackstop.windowMs,
  );
  if (!backstop.allowed) {
    return rateLimitedResponse(Math.ceil((backstop.resetAt - Date.now()) / 1000));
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

  let grant: MediaReadGrant;
  try {
    grant = await prisma.$transaction((tx) =>
      authorizeMediaRead(new PrismaMediaAccessStore(tx), readContext, assetId),
    );
  } catch (error) {
    // Authorization failed: charge the strict refusal budget so the endpoint
    // cannot be used as a free authorization oracle.
    const refused = await limiter.check(
      "mediaReadRefused",
      ip,
      MEDIA_READ_LIMITS.refused.limit,
      MEDIA_READ_LIMITS.refused.windowMs,
    );
    if (!refused.allowed) {
      return rateLimitedResponse(Math.ceil((refused.resetAt - Date.now()) / 1000));
    }
    throw error;
  }

  // Authorization succeeded: charge the context-appropriate budget.
  if (readContext.kind === "owner") {
    const rate = await limiter.check(
      "mediaReadOwner",
      readContext.userId,
      MEDIA_READ_LIMITS.owner.limit,
      MEDIA_READ_LIMITS.owner.windowMs,
    );
    if (!rate.allowed) {
      return rateLimitedResponse(Math.ceil((rate.resetAt - Date.now()) / 1000));
    }
  } else {
    // Session host and session view draws from the per-session budget. The
    // sessionId is validated by the authorization query above (the media is
    // only readable when it belongs to the active slide of a running
    // session), so the budget key is trustworthy.
    const budgetKey = readContext.kind === "sessionHost"
      ? readContext.sessionId
      : readContext.sessionId ?? `${readContext.pin}:${readContext.slideId}`;
    const rate = await limiter.check(
      "mediaReadSession",
      budgetKey,
      MEDIA_READ_LIMITS.session.limit,
      MEDIA_READ_LIMITS.session.windowMs,
    );
    if (!rate.allowed) {
      return rateLimitedResponse(Math.ceil((rate.resetAt - Date.now()) / 1000));
    }
  }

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
