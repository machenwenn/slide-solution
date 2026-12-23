"use client";

import { useEffect, useRef, useState } from "react";
import {
  contentGraphic,
  currentGraphic,
  SLIDE_TIMER_MAX_SECONDS,
  SLIDE_TIMER_MIN_SECONDS,
  t,
} from "@slide-solution/shared";
import { Button, Input } from "@slide-solution/ui";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { graphicRoleName, useGraphicEditor } from "@/lib/graphic-editor-context";
import {
  graphicElementText,
  moveGraphicElementTo,
  patchGraphicRects,
  patchGraphicTextElement,
  patchGraphicTextRange,
} from "@/lib/graphic-editing";
import type { EditorSlide } from "@/components/slides/types";
import { ImagePropertiesPanel } from "./ImagePropertiesPanel";
import type { useGraphicCommit } from "./useGraphicCommit";

type GraphicContentV1 = contentGraphic.GraphicContentV1;
type GraphicElement = contentGraphic.GraphicElement;
type GraphicTextElement = contentGraphic.GraphicTextElement;
type GraphicCommitState = ReturnType<typeof useGraphicCommit>;
type RectField = "x" | "y" | "width" | "height";

function NumberField({
  value,
  label,
  disabled,
  min,
  max,
  dataField,
  onValue,
  onBlur,
}: {
  value: number;
  label: string;
  disabled?: boolean;
  min?: number;
  max?: number;
  dataField?: string;
  onValue: (value: number) => void;
  onBlur: () => void;
}) {
  const [raw, setRaw] = useState(String(value));
  const expected = useRef<{ value: number } | null>(null);
  useEffect(() => {
    const ownChange = expected.current !== null && Object.is(expected.current.value, value);
    expected.current = null;
    if (!ownChange) setRaw(String(value));
  }, [value]);
  return (
    <Input
      type="number"
      aria-label={label}
      data-graphic-number-field={dataField}
      value={raw}
      disabled={disabled}
      min={min}
      max={max}
      step={1}
      onBlur={() => {
        expected.current = null;
        onBlur();
      }}
      onChange={(event) => {
        const next = event.target.value === "" ? Number.NaN : Number(event.target.value);
        expected.current = { value: next };
        setRaw(event.target.value);
        onValue(next);
      }}
      className="w-24"
    />
  );
}

function RectFields({
  graphic,
  element,
  disabled,
  commit,
}: {
  graphic: GraphicContentV1;
  element: GraphicElement;
  disabled: boolean;
  commit: GraphicCommitState["commit"];
}) {
  const { history } = useDeckDraft();
  const constraints = contentGraphic.getElementConstraints(graphic, element.id);
  const group = constraints.groupId ?? element.id;
  const update = (field: RectField, value: number) => {
    const rect = { ...element.rect, [field]: value };
    const next = constraints.groupId
      ? moveGraphicElementTo(graphic, element.id, rect)
      : patchGraphicRects(graphic, { [element.id]: rect });
    commit(next, [`graphic:${group}:rect.${field}`], false);
  };
  const fields: readonly { id: RectField; label: string }[] = [
    { id: "x", label: t("editor.graphic_x") },
    { id: "y", label: t("editor.graphic_y") },
    { id: "width", label: t("editor.graphic_width") },
    { id: "height", label: t("editor.graphic_height") },
  ];
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-sm font-medium text-ink">{t("editor.graphic_position_size")}</legend>
      <div className="grid grid-cols-2 gap-2">
        {fields.map((field) => (
          <label key={field.id} className="flex flex-col gap-1 text-xs text-ink-muted">
            {field.label}
            <NumberField
              value={element.rect[field.id]}
              label={field.label}
              dataField={`${element.id}.${field.id}`}
              disabled={disabled || (field.id !== "x" && field.id !== "y" && !constraints.operations.resize)}
              min={field.id === "width" ? constraints.minWidth : field.id === "height" ? constraints.minHeight : undefined}
              onValue={(value) => update(field.id, value)}
              onBlur={() => history.closeGroup()}
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function TextProperties({
  graphic,
  element,
  disabled,
  editing,
  commit,
}: {
  graphic: GraphicContentV1;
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

export function GraphicPropertiesPanel({
  deckId,
  slide,
  state,
}: {
  deckId: string;
  slide: EditorSlide;
  state: GraphicCommitState;
}) {
  const editor = useGraphicEditor();
  const { data, editor: slideEditor, commit } = state;
  const graphic = data.graphic?.schemaVersion === 1 ? data.graphic as GraphicContentV1 : null;
  const selected = editor.selectedElementId ? graphic?.elements[editor.selectedElementId] : undefined;
  const disabled = !editor.writesEnabled;
  if (data.graphic !== undefined && !graphic) {
    return <p role="note" className="text-sm text-ink-muted">{t("editor.graphic_unsupported")}</p>;
  }
  if (!graphic) return null;
  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-sm">
        {t("editor.timer")}
        <Input
          value={slideEditor.timer}
          onChange={(event) => slideEditor.setTimer(event.target.value)}
          disabled={disabled}
          inputMode="numeric"
          min={SLIDE_TIMER_MIN_SECONDS}
          max={SLIDE_TIMER_MAX_SECONDS}
          type="number"
          required
          step={1}
          aria-invalid={!slideEditor.timerValid}
          className="w-32"
        />
        <span className={slideEditor.timerValid ? "text-xs text-ink-muted" : "text-xs text-danger"}>
          {t("editor.timer_hint")}
        </span>
      </label>
      {disabled && <p role="note" className="text-sm text-ink-muted">{t("editor.graphic_readonly")}</p>}
      {!currentGraphic(data.graphic) && <p role="alert" className="text-sm text-danger">{t("editor.graphic_invalid")}</p>}
      {graphic.preset === "text-image" && (
        <Button
          type="button"
          variant="outline"
          data-invert-graphic-columns
          disabled={disabled}
          onClick={() => commit(contentGraphic.invertTextImageColumns(graphic), ["graphic:imageSide"])}
        >
          {t("editor.graphic_invert_columns")}
        </Button>
      )}
      {editor.overflowIds.length > 0 && (
        <div role="alert" className="rounded-control border border-danger p-2 text-sm text-danger">
          <p>{t("editor.graphic_overflow")}</p>
          <ul className="mt-1 flex flex-col gap-1">
            {editor.overflowIds.map((id) => {
              const element = graphic.elements[id];
              return element ? (
                <li key={id}>
                  <button type="button" className="underline" onClick={() => editor.selectElement(id)}>
                    {graphicRoleName(element.role)}
                  </button>
                </li>
              ) : null;
            })}
          </ul>
        </div>
      )}
      {!selected ? (
        <div className="text-sm text-ink-muted">
          <p>{t("editor.graphic_select_object")}</p>
          <p className="mt-1 text-xs">{t("editor.graphic_edit_hint")}</p>
        </div>
      ) : (
        <section key={selected.id} className="flex flex-col gap-3 border-t border-line pt-3" aria-label={t("editor.graphic_properties")}>
          <h3 className="font-semibold text-ink">{graphicRoleName(selected.role)}</h3>
          {selected.kind === "text" ? (
            <TextProperties
              graphic={graphic}
              element={selected}
              disabled={disabled}
              editing={editor.editingElementId === selected.id}
              commit={commit}
            />
          ) : (
            <ImagePropertiesPanel
              deckId={deckId}
              slide={slide}
              element={selected}
              disabled={disabled}
              commit={commit}
            />
          )}
          <RectFields graphic={graphic} element={selected} disabled={disabled} commit={commit} />
        </section>
      )}
    </div>
  );
}
