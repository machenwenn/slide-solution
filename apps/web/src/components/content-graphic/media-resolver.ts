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

interface CacheEntry {
  readonly context: string;
  readonly descriptor: GraphicMediaDescriptor;
}

export const GRAPHIC_MEDIA_CACHE_LIMIT = 128;
const descriptors = new Map<string, CacheEntry>();
const pendingReads = new Map<string, Promise<GraphicMediaDescriptor | null>>();
let cacheGeneration = 0;

function validDescriptor(descriptor: GraphicMediaDescriptor): boolean {
  return descriptor.assetId.length > 0 &&
    Number.isSafeInteger(descriptor.width) && descriptor.width > 0 &&
    Number.isSafeInteger(descriptor.height) && descriptor.height > 0 && descriptor.mime.length > 0;
}

function contextKey(request: GraphicMediaRequest): string {
  return JSON.stringify([
    request.surface,
    request.pin ?? null,
    request.slideId ?? null,
    request.sessionId ?? null,
  ]);
}

function cacheKey(context: string, assetId: string): string {
  return JSON.stringify([context, assetId]);
}

function sharedReadKey(request: GraphicMediaRequest, assetId: string): string {
  const ownerRequest = request.surface === "thumbnail"
    ? { ...request, surface: "editor" as const }
    : request;
  return cacheKey(contextKey(ownerRequest), assetId);
}

function readDescriptor(key: string): GraphicMediaDescriptor | null {
  const entry = descriptors.get(key);
  if (!entry) return null;
  descriptors.delete(key);
  descriptors.set(key, entry);
  return entry.descriptor;
}

function writeDescriptor(key: string, entry: CacheEntry): void {
  descriptors.delete(key);
  descriptors.set(key, entry);
  if (descriptors.size <= GRAPHIC_MEDIA_CACHE_LIMIT) return;
  const oldest = descriptors.keys().next();
  if (!oldest.done) descriptors.delete(oldest.value);
}

export function rememberGraphicMediaDescriptor(
  descriptor: GraphicMediaDescriptor,
  request: GraphicMediaRequest = { surface: "editor" },
): boolean {
  if (!validDescriptor(descriptor)) return false;
  const context = contextKey(request);
  writeDescriptor(cacheKey(context, descriptor.assetId), {
    context,
    descriptor: { ...descriptor },
  });
  return true;
}

export function clearGraphicMediaDescriptorCache(request?: GraphicMediaRequest): void {
  cacheGeneration += 1;
  pendingReads.clear();
  if (!request) {
    descriptors.clear();
    return;
  }
  const context = contextKey(request);
  for (const [key, entry] of descriptors) {
    if (entry.context === context) descriptors.delete(key);
  }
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
  const context = contextKey(request);
  return async (assetId) => {
    const url = graphicMediaUrl(assetId, request);
    if (!url) return null;
    const key = cacheKey(context, assetId);
    const cached = readDescriptor(key) ?? (request.surface === "thumbnail"
      ? readDescriptor(sharedReadKey(request, assetId))
      : null);
    if (cached) return { ...cached, url };
    const readKey = sharedReadKey(request, assetId);
    const generation = cacheGeneration;
    const existing = pendingReads.get(readKey);
    const read = existing ?? (async () => {
      const response = await fetch(url, {
        method: "HEAD",
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) return null;
      const width = Number(response.headers.get("X-Media-Width"));
      const height = Number(response.headers.get("X-Media-Height"));
      const mime = response.headers.get("Content-Type")?.split(";", 1)[0] ?? "";
      const descriptor = { assetId, width, height, mime };
      return validDescriptor(descriptor) ? descriptor : null;
    })();
    if (!existing) pendingReads.set(readKey, read);
    try {
      const descriptor = await read;
      if (!descriptor || generation !== cacheGeneration) return null;
      if (!rememberGraphicMediaDescriptor(descriptor, request)) return null;
      return { ...descriptor, url };
    } finally {
      if (!existing && pendingReads.get(readKey) === read) pendingReads.delete(readKey);
    }
  };
}
