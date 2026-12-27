import type { Ref } from "react";
import type { contentGraphic } from "@slide-solution/shared";

export type GraphicContentDocument = contentGraphic.GraphicContentDocument;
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
  readonly temporaryRotations?: Readonly<Record<string, number>>;
  readonly viewport?: GraphicViewport;
  /** Scoped ref to the real fitted viewport node, so an editor overlay can
   *  measure the exact element that projects hit targets instead of
   *  querying the document. */
  readonly viewportRef?: Ref<HTMLDivElement>;
  /** Decorative thumbnails must not expose active-editor diagnostic hooks. */
  readonly diagnostics?: boolean;
  readonly className?: string;
  readonly onMediaAvailabilityChange?: (assetId: string, available: boolean) => void;
}
