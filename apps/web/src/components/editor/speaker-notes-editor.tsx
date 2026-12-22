"use client";

import { useState } from "react";
import {
  SPEAKER_NOTE_MAX_LENGTH,
  speakerNoteLength,
  speakerNoteSchema,
  t,
} from "@slide-solution/shared";
import { useDeckDraft } from "@/lib/deck-draft-context";
import type { EditorSlide } from "@/components/slides/types";

// Private speaker note of the selected slide (spec §5/§8). Local text state
// initialized from the draft (so switching slides restores unconfirmed
// text); every change goes to the draft controller, which persists valid
// notes independently of the form's validity. Plain text only: line breaks,
// accents and CJK are preserved. A counter appears near the limit; the same
// bound is enforced server-side.
export function SpeakerNotesEditor({ slide }: { slide: EditorSlide }) {
  const { store } = useDeckDraft();
  // The parent keys this component by slide id: switching slides remounts it
  // and restores that slide's draft note (confirmed or not).
  const [note, setNote] = useState(slide.speakerNotes ?? "");
  const length = speakerNoteLength(note);
  const valid = speakerNoteSchema.safeParse(note).success;
  const nearLimit = length >= SPEAKER_NOTE_MAX_LENGTH * 0.9;

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="speaker-note" className="text-sm font-semibold text-ink">
        {t("editor.speaker_notes_label")}
      </label>
      <textarea
        id="speaker-note"
        value={note}
        rows={4}
        placeholder={t("editor.speaker_notes_placeholder")}
        aria-invalid={!valid}
        onChange={(e) => {
          const value = e.target.value;
          setNote(value);
          store.setSpeakerNote(slide.id, value, speakerNoteSchema.safeParse(value).success);
        }}
        className="min-h-20 w-full resize-y rounded-control border border-line-strong bg-surface px-2 py-1 text-sm text-ink"
      />
      <div className="flex items-center justify-between text-xs text-ink-muted">
        <span>{t("editor.speaker_notes_private")}</span>
        {nearLimit && (
          <span className={valid ? "font-mono" : "font-mono text-danger"}>
            {t("editor.speaker_notes_count", {
              count: length,
              max: SPEAKER_NOTE_MAX_LENGTH,
            })}
          </span>
        )}
      </div>
    </div>
  );
}
