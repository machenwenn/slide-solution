"use client";

import { useEffect, useRef, useState } from "react";
import {
  contentGraphic,
  currentGraphicDocument,
  t,
} from "@slide-solution/shared";
import { Button, Input } from "@slide-solution/ui";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { contentReviewMessageKey } from "@/lib/content-draft";
import { effectiveContentWritesEnabled } from "@/lib/content-write-capabilities";
import { graphicRoleName, useGraphicEditor } from "@/lib/graphic-editor-context";
import {
  graphicElementText,
  patchGraphicRects,
  patchGraphicTextElement,
  patchGraphicTextRange,
} from "@/lib/graphic-editing";
import type { EditorSlide } from "@/components/slides/types";
import { ImagePropertiesPanel } from "./ImagePropertiesPanel";
import { GraphicLayersPanel } from "./GraphicLayersPanel";
import { GraphicObjectActions } from "./GraphicObjectActions";
import { GraphicArrangementPanel, type GraphicArrangementCommand } from "./GraphicArrangementPanel";
import type { useGraphicCommit } from "./useGraphicCommit";

type GraphicContentDocument = contentGraphic.GraphicContentDocument;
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
  step = 1,
  normalize,
  dataField,
  onValue,
  onBlur,
}: {
  value: number;
  label: string;
  disabled?: boolean;
  min?: number;
  max?: number;
  step?: number;
  normalize?: (value: number) => number;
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
      step={step}
      onBlur={() => {
        expected.current = null;
        if (normalize) setRaw(String(value));
        onBlur();
      }}
      onChange={(event) => {
        const next = event.target.value === "" ? Number.NaN : Number(event.target.value);
        const normalized = normalize && Number.isFinite(next) ? normalize(next) : next;
        expected.current = { value: normalized };
        setRaw(event.target.value);
        onValue(normalized);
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
  graphic: GraphicContentDocument;
  element: GraphicElement;
  disabled: boolean;
  commit: GraphicCommitState["commit"];
}) {
  const { history } = useDeckDraft();
  const constraints = contentGraphic.getElementConstraints(graphic, element.id);
  const group = constraints.groupId ?? element.id;
  const update = (field: RectField, value: number) => {
    const rect = { ...element.rect, [field]: value };
    const next = patchGraphicRects(graphic, { [element.id]: rect });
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
              min={field.id === "width" ? constraints.minWidth : field.id === "height" ? constraints.minHeight : -contentGraphic.GRAPHIC_COORDINATE_LIMIT}
              max={field.id === "width" || field.id === "height" ? contentGraphic.GRAPHIC_DIMENSION_LIMIT : contentGraphic.GRAPHIC_COORDINATE_LIMIT}
              onValue={(value) => update(field.id, value)}
              onBlur={() => history.closeGroup()}
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function RotationProperties({
  graphic,
  elementId,
  rotation,
  disabled,
  commit,
}: {
  graphic: contentGraphic.GraphicContentV2;
  elementId: string;
  rotation: number;
  disabled: boolean;
  commit: GraphicCommitState["commit"];
}) {
  const { history } = useDeckDraft();
  const update = (value: number, isolated: boolean) => {
    if (!Number.isFinite(value)) return;
    const next = contentGraphic.patchGraphicRotations(graphic, { [elementId]: value });
    if (next === graphic) return;
    commit(next, [`graphic:${elementId}:rotation`], isolated);
  };
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-1 text-xs text-ink-muted">
        {t("editor.graphic_rotation")}
        <NumberField
          value={rotation}
          label={t("editor.graphic_rotation")}
          dataField={`${elementId}.rotation`}
          disabled={disabled}
          step={0.1}
          normalize={contentGraphic.normalizeGraphicRotation}
          onValue={(value) => update(value, false)}
          onBlur={() => history.closeGroup()}
        />
      </label>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-reset-graphic-rotation
        disabled={disabled || rotation === 0}
        onClick={() => update(0, true)}
      >
        {t("editor.graphic_rotation_reset")}
      </Button>
    </div>
  );
}

function TextProperties({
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

function GraphicSelectionList({
  graphic,
  selectedIds,
  onToggle,
  onSelect,
}: {
  graphic: GraphicContentDocument;
  selectedIds: readonly string[];
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
}) {
  return (
    <div
      role="group"
      aria-label={t("editor.graphic_multiple_selection")}
      data-graphic-selection-list
      className="flex flex-col gap-1"
    >
      {graphic.elementOrder.map((id) => {
        const element = graphic.elements[id];
        if (!element) return null;
        const selected = selectedIds.includes(id);
        const name = graphicRoleName(element.role);
        return (
          <div
            key={id}
            data-graphic-selection-row={id}
            data-selected={selected ? "true" : "false"}
            className="flex min-h-11 items-center gap-2 rounded-control border border-line px-2"
          >
            <label className="flex h-11 w-11 shrink-0 items-center justify-center">
              <input
                type="checkbox"
                aria-label={name}
                data-graphic-selection-checkbox={id}
                checked={selected}
                onChange={() => onToggle(id)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  onToggle(id);
                }}
                className="h-5 w-5 accent-primary"
              />
            </label>
            <button
              type="button"
              data-graphic-selection-button={id}
              aria-pressed={selected}
              onClick={() => onSelect(id)}
              className="min-h-11 flex-1 text-left text-sm text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              {name}
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function GraphicPropertiesPanel({
  deckId,
  slide,
  state,
  explicitSource = false,
}: {
  deckId: string;
  slide: EditorSlide;
  state: GraphicCommitState;
  explicitSource?: boolean;
}) {
  const editor = useGraphicEditor();
  const { store } = useDeckDraft();
  const [layersOpen, setLayersOpen] = useState(false);
  const { data, commit } = state;
  const graphic = data.graphic?.schemaVersion === 1 || data.graphic?.schemaVersion === 2
    ? data.graphic as GraphicContentDocument
    : null;
  const selectedIds = editor.selectedElementIds.filter((id) => graphic?.elements[id]);
  const selected = selectedIds.length === 1 ? graphic?.elements[selectedIds[0] as string] : undefined;
  const selectedRotation = selected && "rotation" in selected && typeof selected.rotation === "number"
    ? selected.rotation
    : null;
  const selectionListVisible = editor.multiSelectMode || selectedIds.length > 1;
  const disabled = explicitSource
    ? !effectiveContentWritesEnabled(graphic, editor.contentWritesEnabled, editor.mediaWritesEnabled)
    : !editor.writesEnabled;
  const conversionDisabled = !editor.writesEnabled;
  const capabilityMessage = t(editor.contentWritesEnabled
    ? "editor.content_media_activation_required"
    : "editor.content_editing_activation_required");
  const reviewMessage = editor.contentReviewReason
    ? t(contentReviewMessageKey(editor.contentReviewReason))
    : null;
  const disabledMessage = explicitSource ? capabilityMessage : reviewMessage ?? capabilityMessage;
  const conversionDisabledMessage = reviewMessage ?? capabilityMessage;
  if (data.graphic !== undefined && !graphic) {
    return <p role="note" className="text-sm text-ink-muted">{t("editor.graphic_unsupported")}</p>;
  }
  if (!graphic) return null;
  const latestV2 = (): contentGraphic.GraphicContentV2 | null => {
    const current = store.getSnapshot().slides[slide.id]?.data;
    if (current?.type !== "content") return null;
    const document = currentGraphicDocument(current.graphic);
    return document?.schemaVersion === 2 ? document : null;
  };
  const applyLayerCommand = (command: contentGraphic.GraphicLayerCommand) => {
    const current = latestV2();
    if (!current || disabled) return;
    const next = contentGraphic.reorderGraphicElements(current, selectedIds, command);
    if (next === current) return;
    commit(next, selectedIds.map((id) => `graphic:${id}:layer:${command}`));
  };
  const dropLayers = (ids: readonly string[], visualIndex: number) => {
    const current = latestV2();
    if (!current || disabled) return;
    const next = contentGraphic.moveGraphicElementsToVisualIndex(current, ids, visualIndex);
    if (next === current) return;
    commit(next, ids.map((id) => `graphic:${id}:layer:drop`));
  };
  const applyArrangement = (command: GraphicArrangementCommand): contentGraphic.GraphicArrangementError | null => {
    const current = latestV2();
    if (!current || disabled) return null;
    const result = command.kind === "align"
      ? contentGraphic.alignGraphicElements(current, selectedIds, command.command, editor.alignmentTarget)
      : contentGraphic.distributeGraphicElements(current, selectedIds, command.axis, editor.alignmentTarget);
    if (!result.ok) return result.error;
    const ids = Object.keys(result.rectangles);
    if (ids.length === 0) return null;
    const action = command.kind === "align" ? `align:${command.command}` : `distribute:${command.axis}`;
    commit(
      patchGraphicRects(current, result.rectangles),
      ids.map((id) => `graphic:${id}:arrangement:${action}`),
    );
    return null;
  };
  return (
    <div data-graphic-properties-panel className="flex flex-col gap-4">
      {graphic.schemaVersion === 2 && (
        <div className="min-[900px]:hidden">
          <GraphicObjectActions deckId={deckId} slide={slide} />
        </div>
      )}
      {graphic.schemaVersion === 1 && (
      <div className="flex flex-col gap-2 border-b border-line pb-4">
        <Button
          type="button"
          variant="outline"
          data-convert-graphic-v2
          disabled={conversionDisabled}
          onClick={() => commit(
            contentGraphic.convertGraphicV1ToV2(graphic),
            ["graphic:conversion"],
            true,
            null,
          )}
        >
          {t("editor.graphic_convert_v2")}
        </Button>
        {conversionDisabled && (
          <p role="note" className="text-sm text-ink-muted">
            {conversionDisabledMessage}
          </p>
        )}
      </div>
      )}
      {disabled && (
        <p
          role="note"
          data-content-review={explicitSource ? undefined : editor.contentReviewReason}
          className="text-sm text-ink-muted"
        >
          {disabledMessage}
        </p>
      )}
      {!currentGraphicDocument(data.graphic) && <p role="alert" className="text-sm text-danger">{t("editor.graphic_invalid")}</p>}
      <div className="flex flex-col gap-2">
        <Button
          type="button"
          variant={editor.multiSelectMode ? "primary" : "outline"}
          size="sm"
          data-graphic-multiselect-toggle
          aria-pressed={editor.multiSelectMode}
          onClick={() => editor.setMultiSelectMode(!editor.multiSelectMode)}
        >
          {editor.multiSelectMode
            ? t("editor.graphic_single_selection")
            : t("editor.graphic_multiple_selection")}
        </Button>
        <p aria-live="polite" data-graphic-selected-count className="text-sm text-ink-muted">
          {t("editor.graphic_selected_count", { count: selectedIds.length })}
        </p>
      </div>
      {graphic.schemaVersion === 2 && (
        <div className="flex flex-col gap-2 border-t border-line pt-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-graphic-layers-toggle
            aria-expanded={layersOpen}
            aria-controls="graphic-layers-panel"
            onClick={() => setLayersOpen((open) => !open)}
          >
            {t("editor.graphic_layers")}
          </Button>
          {layersOpen && (
            <div id="graphic-layers-panel">
              <GraphicLayersPanel
                graphic={graphic}
                selectedIds={selectedIds}
                disabled={disabled}
                scopeId={slide.id}
                onSelect={editor.selectElement}
                onCommand={applyLayerCommand}
                onDrop={dropLayers}
              />
            </div>
          )}
        </div>
      )}
      {graphic.schemaVersion === 2 && selectedIds.length > 0 ? (
        <GraphicArrangementPanel
          key={`${editor.alignmentTarget}:${selectedIds.join("\u0000")}`}
          graphic={graphic}
          selectedIds={selectedIds}
          disabled={disabled}
          onArrange={applyArrangement}
        />
      ) : null}
      {selectionListVisible ? (
        <GraphicSelectionList
          graphic={graphic}
          selectedIds={selectedIds}
          onToggle={(id) => editor.selectElement(id, { additive: true })}
          onSelect={(id) => editor.selectElement(id)}
        />
      ) : (
        <label className="flex flex-col gap-1 text-sm">
          {t("editor.graphic_object_selector")}
          <select
            aria-label={t("editor.graphic_object_selector")}
            data-graphic-object-selector
            value={selected?.id ?? ""}
            onChange={(event) => editor.selectElement(event.target.value || null)}
            className="min-h-11 rounded-control border border-line-strong bg-surface px-2 py-2 text-ink"
          >
            <option value="">{t("editor.graphic_no_object_selected")}</option>
            {graphic.elementOrder.map((id) => {
              const element = graphic.elements[id];
              return element ? <option key={id} value={id}>{graphicRoleName(element.role)}</option> : null;
            })}
          </select>
        </label>
      )}
      {selectedIds.length > 1 ? (
        <section
          data-graphic-multiple-selection
          className="flex flex-col gap-2 border-t border-line pt-3 text-sm text-ink-muted"
          aria-label={t("editor.graphic_multiple_selection")}
        >
          <h3 className="font-semibold text-ink">{t("editor.graphic_multiple_selection")}</h3>
          <p>{t("editor.graphic_selected_count", { count: selectedIds.length })}</p>
          <p>{t("editor.graphic_mixed_values")}</p>
        </section>
      ) : !selected ? (
        <div className="text-sm text-ink-muted">
          <p>{t("editor.graphic_select_object")}</p>
          <p className="mt-1 text-xs">{t("editor.graphic_edit_hint")}</p>
        </div>
      ) : (
        <section key={selected.id} className="flex flex-col gap-3 border-t border-line pt-3" aria-label={t("editor.graphic_properties")}>
          <h3 className="font-semibold text-ink">{graphicRoleName(selected.role)}</h3>
          <Button
            type="button"
            variant="outline"
            data-recenter-graphic-element
            disabled={disabled}
            onClick={() => commit(
              patchGraphicRects(graphic, {
                [selected.id]: {
                  ...selected.rect,
                  x: (contentGraphic.GRAPHIC_SURFACE_WIDTH - selected.rect.width) / 2,
                  y: (contentGraphic.GRAPHIC_SURFACE_HEIGHT - selected.rect.height) / 2,
                },
              }),
              [`graphic:${selected.id}:recenter`],
            )}
          >
            {t("editor.graphic_recenter")}
          </Button>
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
          {graphic.schemaVersion === 2 && selectedRotation !== null ? (
            <RotationProperties
              graphic={graphic}
              elementId={selected.id}
              rotation={selectedRotation}
              disabled={disabled}
              commit={commit}
            />
          ) : null}
        </section>
      )}
    </div>
  );
}
