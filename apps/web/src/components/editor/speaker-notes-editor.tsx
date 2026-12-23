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

// Private speaker note of the selected slide (spec §5/§8). The DRAFT is the
// source of truth: the textarea renders the draft value and every change goes
// straight to the draft controller, which persists valid notes independently
// of the form's validity. An explicit conflict reload therefore updates the
// note immediately, and unconfirmed text survives slide changes (the parent
// keys this component by slide id). Plain text only: line breaks, accents and
// CJK are preserved. Fixed height with internal scrolling (never a free resize
// that would push panels off screen), collapsible for low-height screens,
// counter near the limit; the same bound is enforced server-side.
export function SpeakerNotesEditor({ slide }: { slide: EditorSlide }) {
  const { store, snapshot } = useDeckDraft();
  const [collapsed, setCollapsed] = useState(false);
  const draft = snapshot.slides[slide.id];
  const note = (draft ? draft.speakerNotes : slide.speakerNotes) ?? "";
  const length = speakerNoteLength(note);
  const valid = speakerNoteSchema.safeParse(note).success;
  const nearLimit = length >= SPEAKER_NOTE_MAX_LENGTH * 0.9;

  return (
    <div className="flex shrink-0 flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="speaker-note" className="text-sm font-semibold text-ink">
          {t("editor.speaker_notes_label")}
        </label>
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-controls="speaker-note"
          onClick={() => setCollapsed((c) => !c)}
          className="flex h-11 min-w-11 items-center justify-center rounded-control px-2 text-xs text-ink-muted transition-colors duration-fast hover:bg-surface-muted"
        >
          {collapsed ? t("editor.expand_notes") : t("editor.collapse_notes")}
        </button>
      </div>
      {!collapsed && (
        <>
          <textarea
            id="speaker-note"
            value={note}
            placeholder={t("editor.speaker_notes_placeholder")}
            aria-invalid={!valid}
            onChange={(e) => {
              const value = e.target.value;
              store.setSpeakerNote(slide.id, value, speakerNoteSchema.safeParse(value).success);
            }}
            className="h-24 w-full resize-none overflow-y-auto rounded-control border border-line-strong bg-surface px-2 py-1 text-sm text-ink min-[900px]:h-28 xl:h-32"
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
        </>
      )}
    </div>
  );
}
