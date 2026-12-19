import { z } from "zod";

// Deck title bounds live here (not in the router) so the API and the editor
// inputs enforce exactly the same rule — same pattern as the slide timer.
export const DECK_TITLE_MAX_LENGTH = 200;

export const deckTitleSchema = z
  .string()
  .trim()
  .min(1)
  .max(DECK_TITLE_MAX_LENGTH);
