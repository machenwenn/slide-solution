import {
  currentGraphicDocument,
  isQuizCategory,
  SLIDE_TYPES,
  type SlideData,
} from "@slide-solution/shared";

// Tile visual policy (pure, unit-tested). One classification drives every
// navigator host (desktop column, drawer, mobile list, grid) so a slide
// never shows a different visual policy depending on where it is rendered.
// Quiz classification comes from the shared registry, never from a second
// type list maintained here.

export type SlideTileKind =
  | "quiz"
  | "classic-content"
  | "graphic-content"
  | "graphic-unsupported"
  | "generic"
  | "unknown";

export function slideTileKind(type: string, data: SlideData): SlideTileKind {
  if (!(SLIDE_TYPES as readonly string[]).includes(type)) return "unknown";
  if (isQuizCategory(type)) return "quiz";
  if (type === "content") {
    if (data.type === "content" && data.graphic !== undefined) {
      return currentGraphicDocument(data.graphic) ? "graphic-content" : "graphic-unsupported";
    }
    return "classic-content";
  }
  return "generic";
}

/** Only non-quiz, non-content registered types keep a visible type name
 *  next to their icon; quiz tiles show their icon alone and content tiles
 *  show the authored miniature. */
export function tileShowsTypeName(kind: SlideTileKind): boolean {
  return kind === "generic" || kind === "unknown";
}
