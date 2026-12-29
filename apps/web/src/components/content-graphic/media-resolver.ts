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

export interface GraphicMediaDescriptor {
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
  readonly mime: string;
}

interface CacheEntry {
  readonly descriptor: GraphicMediaDescriptor;
}

export const GRAPHIC_MEDIA_CACHE_LIMIT = 256;

// Descriptors (dimensions, MIME) are intrinsic to a media asset: they do not
// depend on who is asking or from which surface. The cache is therefore keyed
// by assetId alone, so a descriptor learned during import or library browse
// in the editor is reused when the same asset renders on a slide, a
// projector, or a player phone. Authorization is still enforced by the API
// route on every GET; this cache only avoids the redundant HEAD probe.
const descriptors = new Map<string, CacheEntry>();
const pendingReads = new Map<string, Promise<GraphicMediaDescriptor | null>>();
let cacheGeneration = 0;

function validDescriptor(descriptor: GraphicMediaDescriptor): boolean {
  return descriptor.assetId.length > 0 &&
    Number.isSafeInteger(descriptor.width) && descriptor.width > 0 &&
    Number.isSafeInteger(descriptor.height) && descriptor.height > 0 && descriptor.mime.length > 0;
}

function readDescriptor(assetId: string): GraphicMediaDescriptor | null {
  const entry = descriptors.get(assetId);
  if (!entry) return null;
  descriptors.delete(assetId);
  descriptors.set(assetId, entry);
  return entry.descriptor;
}

function writeDescriptor(entry: CacheEntry): void {
  const assetId = entry.descriptor.assetId;
  descriptors.delete(assetId);
  descriptors.set(assetId, entry);
  if (descriptors.size <= GRAPHIC_MEDIA_CACHE_LIMIT) return;
  const oldest = descriptors.keys().next();
  if (!oldest.done) descriptors.delete(oldest.value);
}

export function rememberGraphicMediaDescriptor(
  descriptor: GraphicMediaDescriptor,
  _request: GraphicMediaRequest = { surface: "editor" },
): boolean {
  if (!validDescriptor(descriptor)) return false;
  writeDescriptor({ descriptor: { ...descriptor } });
  return true;
}

export function rememberGraphicMediaDescriptors(
  items: readonly GraphicMediaDescriptor[],
): number {
  let remembered = 0;
  for (const item of items) {
    if (rememberGraphicMediaDescriptor(item)) remembered += 1;
  }
  return remembered;
}

export function clearGraphicMediaDescriptorCache(_request?: GraphicMediaRequest): void {
  cacheGeneration += 1;
  pendingReads.clear();
  descriptors.clear();
}

// Centralized URL construction: parameter order is stable so browser HTTP
// cache keys are consistent across surfaces and renders.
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

    // Fast path: descriptor already known from import, library browse, or a
    // previous resolve. Skip the HEAD probe entirely and let the GET carry
    // authorization.
    const cached = readDescriptor(assetId);
    if (cached) return { ...cached, url };

    // Slow path: descriptor unknown. Probe with HEAD once per asset; concurrent
    // requests for the same asset share the in-flight read.
    const generation = cacheGeneration;
    const existing = pendingReads.get(assetId);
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
    if (!existing) pendingReads.set(assetId, read);
    try {
      const descriptor = await read;
      if (!descriptor || generation !== cacheGeneration) return null;
      if (!rememberGraphicMediaDescriptor(descriptor, request)) return null;
      return { ...descriptor, url };
    } finally {
      if (!existing && pendingReads.get(assetId) === read) pendingReads.delete(assetId);
    }
  };
}
