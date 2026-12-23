import type {
  GraphicMediaResolver,
  GraphicMediaSurface,
} from "./render/types";

export interface GraphicMediaRequest {
  readonly surface: GraphicMediaSurface;
  readonly pin?: string;
  readonly slideId?: string;
  readonly sessionId?: string;
}

export function graphicMediaUrl(assetId: string, request: GraphicMediaRequest): string | null {
  const parameters = new URLSearchParams();
  if (request.surface === "projector" || request.surface === "player") {
    if (!request.pin || !request.slideId) return null;
    parameters.set("pin", request.pin);
    parameters.set("slideId", request.slideId);
    if (request.sessionId) parameters.set("sessionId", request.sessionId);
  }
  const query = parameters.size > 0 ? `?${parameters.toString()}` : "";
  return `/api/media/${encodeURIComponent(assetId)}${query}`;
}

export function createGraphicMediaResolver(
  request: GraphicMediaRequest,
): GraphicMediaResolver {
  return async (assetId) => {
    const url = graphicMediaUrl(assetId, request);
    if (!url) return null;
    const response = await fetch(url, {
      method: "HEAD",
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return null;
    const width = Number(response.headers.get("X-Media-Width"));
    const height = Number(response.headers.get("X-Media-Height"));
    const mime = response.headers.get("Content-Type")?.split(";", 1)[0] ?? "";
    if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0 || !mime) {
      return null;
    }
    return { assetId, width, height, mime, url };
  };
}
