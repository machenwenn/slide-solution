"use client";

import { useEffect, useRef } from "react";
import { t } from "@slide-solution/shared";
import { Button } from "@slide-solution/ui";
import { useDeckDraft } from "@/lib/deck-draft-context";
import {
  graphicElementText,
  patchGraphicTextElement,
  patchGraphicTextRange,
} from "@/lib/graphic-editing";
import { NumberField } from "./NumberField";
import type {
  GraphicContentDocument,
  GraphicTextElement,
  GraphicCommitState,
} from "./GraphicPropertiesPanel-types";

export function TextProperties({
  graphic,
  element,
  disabled,
  editing,
  commit,
}: {
  graphic: GraphicContentDocument;
  element: GraphicTextElement;
  disabled: boolean;
  editing: boolean;
  commit: GraphicCommitState["commit"];
}) {
  const { history } = useDeckDraft();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (editing) textareaRef.current?.focus();
  }, [editing]);
  const segments = element.paragraphs.flatMap((paragraph) => paragraph.segments);
  const bold = segments.length > 0 && segments.every((segment) => segment.bold);
  const italic = segments.length > 0 && segments.every((segment) => segment.italic);
  const update = (patch: Parameters<typeof patchGraphicTextElement>[2], field: string, isolated = true) => {
    commit(patchGraphicTextElement(graphic, element.id, patch), [`graphic:${element.id}:${field}`], isolated);
  };
  const styleSelection = (field: "bold" | "italic") => {
    const value = field === "bold" ? !bold : !italic;
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? 0;
    const end = textarea?.selectionEnd ?? 0;
    const next = textarea && start !== end
      ? patchGraphicTextRange(graphic, element.id, start, end, { [field]: value })
      : patchGraphicTextElement(graphic, element.id, { [field]: value });
    commit(next, [`graphic:${element.id}:${field}`]);
    if (textarea && start !== end) {
      textarea.focus();
      textarea.setSelectionRange(start, end);
    }
  };
  return (
    <>
      <label className="flex flex-col gap-1 text-sm">
        {t("editor.graphic_edit_text")}
        <textarea
          ref={textareaRef}
          data-graphic-text-input={element.id}
          value={graphicElementText(element)}
          disabled={disabled}
          rows={5}
          onChange={(event) => update({ text: event.target.value }, "text", false)}
          onBlur={() => history.closeGroup()}
          className="rounded-control border border-line-strong bg-surface px-2 py-1 text-ink"
        />
      </label>
      <label className="flex items-center justify-between gap-2 text-sm">
        {t("editor.graphic_font_size")}
        <NumberField
          value={element.fontSize}
          label={t("editor.graphic_font_size")}
          dataField={`${element.id}.fontSize`}
          disabled={disabled}
          min={18}
          max={120}
          onValue={(fontSize) => update({ fontSize }, "fontSize", false)}
          onBlur={() => history.closeGroup()}
        />
      </label>
      <label className="flex items-center justify-between gap-2 text-sm">
        {t("editor.graphic_color")}
        <input
          type="color"
          aria-label={t("editor.graphic_color")}
          value={element.color}
          disabled={disabled}
          onChange={(event) => update({ color: event.target.value }, "color")}
          className="h-11 w-16 rounded-control border border-line-strong bg-surface"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        {t("editor.graphic_alignment")}
        <select
          aria-label={t("editor.graphic_alignment")}
          value={element.align}
          disabled={disabled}
          onChange={(event) => update({ align: event.target.value as GraphicTextElement["align"] }, "align")}
          className="rounded-control border border-line-strong bg-surface px-2 py-2 text-ink"
        >
          <option value="left">{t("editor.graphic_align_left")}</option>
          <option value="center">{t("editor.graphic_align_center")}</option>
          <option value="right">{t("editor.graphic_align_right")}</option>
        </select>
      </label>
      <div className="flex gap-2">
        <Button
          type="button"
          variant={bold ? "primary" : "outline"}
          aria-pressed={bold}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => styleSelection("bold")}
        >
          {t("editor.graphic_bold")}
        </Button>
        <Button
          type="button"
          variant={italic ? "primary" : "outline"}
          aria-pressed={italic}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => styleSelection("italic")}
        >
          {t("editor.graphic_italic")}
        </Button>
      </div>
    </>
  );
}
