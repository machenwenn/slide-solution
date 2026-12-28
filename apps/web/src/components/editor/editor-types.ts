import type { ContentSlideData, SlideTypeName } from "@slide-solution/shared";
import type { ContentCompositionLayout } from "@slide-solution/shared/authoring";
import type { EditorSlide } from "@/components/slides";

export type DeckSlide = EditorSlide;

export type AddSlideInput = {
  id: string;
  type: SlideTypeName;
  data?: ContentSlideData;
  contentLayout?: ContentCompositionLayout;
  imageId?: string | null;
};

export type MobileView = "slides" | "preview" | "edit" | "notes";

/** DOM id of the grid view layer, shared by the navigator toggle
 *  (aria-controls) and the overlay itself. */
export const GRID_OVERLAY_ID = "slide-grid-overlay";
