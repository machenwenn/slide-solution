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

interface GraphicMediaDescriptor {
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
  readonly mime: string;
}

const descriptors = new Map<string, GraphicMediaDescriptor>();

function validDescriptor(descriptor: GraphicMediaDescriptor): boolean {
  return descriptor.assetId.length > 0 &&
    Number.isSafeInteger(descriptor.width) && descriptor.width > 0 &&
    Number.isSafeInteger(descriptor.height) && descriptor.height > 0 && descriptor.mime.length > 0;
}

export function rememberGraphicMediaDescriptor(descriptor: GraphicMediaDescriptor): boolean {
  if (!validDescriptor(descriptor)) return false;
  descriptors.set(descriptor.assetId, { ...descriptor });
  return true;
}

export function clearGraphicMediaDescriptorCache(): void {
  descriptors.clear();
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
    const cached = descriptors.get(assetId);
    if (cached) return { ...cached, url };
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
    rememberGraphicMediaDescriptor({ assetId, width, height, mime });
    return { assetId, width, height, mime, url };
  };
}
