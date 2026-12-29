import { describe, expect, it } from "vitest";
import {
  normalizeSpeakerNote,
  SPEAKER_NOTE_MAX_LENGTH,
  speakerNoteLength,
  speakerNoteSchema,
} from "./speaker-notes";

describe("speakerNoteSchema", () => {
  it("accepts a note at the limit", () => {
    expect(speakerNoteSchema.safeParse("a".repeat(SPEAKER_NOTE_MAX_LENGTH)).success).toBe(true);
  });

  it("rejects a note over the limit", () => {
    expect(
      speakerNoteSchema.safeParse("a".repeat(SPEAKER_NOTE_MAX_LENGTH + 1)).success,
    ).toBe(false);
  });

  it("counts Unicode code points, not UTF-16 code units", () => {
    // Emoji are surrogate pairs: 4000 emoji = 8000 UTF-16 units but 4000 points.
    const emoji = "😀".repeat(SPEAKER_NOTE_MAX_LENGTH);
    expect(speakerNoteLength(emoji)).toBe(SPEAKER_NOTE_MAX_LENGTH);
    expect(speakerNoteSchema.safeParse(emoji).success).toBe(true);
    expect(speakerNoteSchema.safeParse(emoji + "😀").success).toBe(false);
  });

  it("accepts CJK text within the limit", () => {
    const cjk = "你".repeat(SPEAKER_NOTE_MAX_LENGTH);
    expect(speakerNoteSchema.safeParse(cjk).success).toBe(true);
  });
});

describe("normalizeSpeakerNote", () => {
  it("treats null and undefined as no note", () => {
    expect(normalizeSpeakerNote(null)).toBeNull();
    expect(normalizeSpeakerNote(undefined)).toBeNull();
  });

  it("treats whitespace-only strings as an explicit erase", () => {
    expect(normalizeSpeakerNote("")).toBeNull();
    expect(normalizeSpeakerNote("   ")).toBeNull();
    expect(normalizeSpeakerNote(" \n\t ")).toBeNull();
  });

  it("preserves line breaks, accents and CJK verbatim", () => {
    const note = "  Ligne 1\nLigne 2 accentuée\n第三行  ";
    expect(normalizeSpeakerNote(note)).toBe(note);
  });
});
