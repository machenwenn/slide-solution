import type { ContentSlideData, SlideTypeName } from "@slide-solution/shared";
import type { EditorSlide } from "@/components/slides";

export type DeckSlide = EditorSlide;

export type AddSlideInput = {
  id: string;
  type: SlideTypeName;
  data?: ContentSlideData;
  imageId?: string | null;
};

export type MobileView = "slides" | "preview" | "edit" | "notes";
