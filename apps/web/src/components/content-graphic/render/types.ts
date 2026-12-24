import type { contentGraphic } from "@slide-solution/shared";

export type GraphicContentDocument = contentGraphic.GraphicContentV1;
export type GraphicRect = contentGraphic.GraphicRect;

export type GraphicMediaSurface = "editor" | "projector" | "player" | "thumbnail";

export interface GraphicMediaSource {
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
  readonly mime: string;
  readonly url: string;
}

export type GraphicMediaResolver = (
  assetId: string,
  surface: GraphicMediaSurface,
) => Promise<GraphicMediaSource | null>;

export interface GraphicViewport {
  readonly width: number;
  readonly height: number;
}

export interface ContentGraphicRendererProps {
  readonly document: GraphicContentDocument;
  readonly resolveMedia: GraphicMediaResolver;
  readonly surface?: GraphicMediaSurface;
  readonly temporaryRects?: Readonly<Record<string, GraphicRect>>;
  readonly temporaryFocal?: Readonly<Record<string, contentGraphic.GraphicPoint>>;
  readonly viewport?: GraphicViewport;
  readonly className?: string;
  readonly onOverflowChange?: (elementIds: readonly string[]) => void;
  readonly onMediaAvailabilityChange?: (assetId: string, available: boolean) => void;
}
