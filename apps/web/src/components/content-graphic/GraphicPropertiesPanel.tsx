"use client";

import { useState } from "react";
import {
  contentGraphic,
  currentGraphicDocument,
  t,
} from "@slide-solution/shared";
import { Button } from "@slide-solution/ui";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { graphicRoleName, useGraphicEditor } from "@/lib/graphic-editor-context";
import { patchGraphicRects } from "@/lib/graphic-editing";
import type { EditorSlide } from "@/components/slides/types";
import { ImagePropertiesPanel } from "./ImagePropertiesPanel";
import { GraphicLayersPanel } from "./GraphicLayersPanel";
import { GraphicObjectActions } from "./GraphicObjectActions";
import { GraphicArrangementPanel, type GraphicArrangementCommand } from "./GraphicArrangementPanel";
import { RectFields } from "./RectFields";
import { RotationProperties } from "./RotationProperties";
import { TextProperties } from "./TextProperties";
import { GraphicSelectionList } from "./GraphicSelectionList";
import type { GraphicContentDocument, GraphicCommitState } from "./GraphicPropertiesPanel-types";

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
  const { store } = useDeckDraft();
  const [layersOpen, setLayersOpen] = useState(false);
  const { data, commit } = state;
  const graphic = data.graphic?.schemaVersion === 2
    ? data.graphic as GraphicContentDocument
    : null;
  const selectedIds = editor.selectedElementIds.filter((id) => graphic?.elements[id]);
  const selected = selectedIds.length === 1 ? graphic?.elements[selectedIds[0] as string] : undefined;
  const selectedRotation = selected && "rotation" in selected && typeof selected.rotation === "number"
    ? selected.rotation
    : null;
  const selectionListVisible = editor.multiSelectMode || selectedIds.length > 1;
  const disabled = !editor.writesEnabled;
  const disabledMessage = !editor.mediaWritesEnabled
    ? t("editor.media_writes_unavailable")
    : null;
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
        <GraphicObjectActions deckId={deckId} slide={slide} />
      )}
      {disabled && disabledMessage && (
        <p
          role="note"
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
