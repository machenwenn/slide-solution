import { z } from "zod";

// Speaker notes bounds live here (not in the router) so the editor UI and the
// API enforce exactly the same rule — same pattern as the deck title.
// The limit counts Unicode code points (not UTF-16 code units) so Chinese
// text and accented characters behave identically on client and server.
export const SPEAKER_NOTE_MAX_LENGTH = 4000;

export function speakerNoteLength(value: string): number {
  return Array.from(value).length;
}

/** Raw input bound: a string within the code-point limit. Nullish means
 *  "no note". Whitespace-only normalization happens in normalizeSpeakerNote.
 *  zod's .max() counts UTF-16 code units, so the bound is enforced only
 *  through the code-point refine below. */
export const speakerNoteSchema = z
  .string()
  .refine((v) => speakerNoteLength(v) <= SPEAKER_NOTE_MAX_LENGTH, {
    message: "Speaker note is too long",
  });

/**
 * Normalizes a note before persistence: a string composed only of whitespace
 * is an explicit erase (null); any other text is stored verbatim so line
 * breaks, accents and CJK characters survive the round trip.
 */
export function normalizeSpeakerNote(value: string | null | undefined): string | null {
  if (value == null) return null;
  return value.trim() === "" ? null : value;
}
