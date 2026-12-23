import { MediaServiceError, toMediaDescriptor, type MediaDescriptor, type MediaRecord } from "./lifecycle";

export type MediaReadContext =
  | { readonly kind: "owner"; readonly userId: string }
  | { readonly kind: "sessionHost"; readonly userId: string; readonly sessionId: string }
  | { readonly kind: "sessionView"; readonly pin: string; readonly sessionId?: string; readonly slideId: string };

export interface MediaReadGrant {
  readonly descriptor: MediaDescriptor;
  readonly storageKey: string;
  readonly mime: string;
  readonly size: number;
  readonly cacheControl: "private, max-age=3600, immutable";
}

export interface MediaAccessStore {
  findOwnerMedia(userId: string, assetId: string): Promise<MediaRecord | null>;
  findHostSessionMedia(userId: string, sessionId: string, assetId: string): Promise<MediaRecord | null>;
  findPublicSessionMedia(
    pin: string,
    sessionId: string | undefined,
    slideId: string,
    assetId: string,
  ): Promise<MediaRecord | null>;
}

export async function authorizeMediaRead(
  store: MediaAccessStore,
  context: MediaReadContext,
  assetId: string,
): Promise<MediaReadGrant> {
  const media = context.kind === "owner"
    ? await store.findOwnerMedia(context.userId, assetId)
    : context.kind === "sessionHost"
      ? await store.findHostSessionMedia(context.userId, context.sessionId, assetId)
      : await store.findPublicSessionMedia(context.pin, context.sessionId, context.slideId, assetId);
  if (!media) throw new MediaServiceError("MEDIA_NOT_FOUND", "Media not found");
  const descriptor = toMediaDescriptor(media);
  if (!media.storageKey) throw new MediaServiceError("MEDIA_INCOMPLETE", "Media storage is incomplete");
  return {
    descriptor,
    storageKey: media.storageKey,
    mime: media.mime,
    size: media.size,
    cacheControl: "private, max-age=3600, immutable",
  };
}
