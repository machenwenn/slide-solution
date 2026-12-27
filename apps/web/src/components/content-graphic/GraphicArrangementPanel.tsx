"use client";

import React, { useState } from "react";
import { contentGraphic, t } from "@slide-solution/shared";
import { Button } from "@slide-solution/ui";
import { useGraphicEditor } from "../../lib/graphic-editor-context";

export type GraphicArrangementCommand =
  | { readonly kind: "align"; readonly command: contentGraphic.GraphicAlignmentCommand }
  | { readonly kind: "distribute"; readonly axis: contentGraphic.GraphicDistributionAxis };

function errorMessage(error: contentGraphic.GraphicArrangementError): string {
  if (error === "empty-selection") return t("editor.graphic_arrange_empty");
  if (error === "minimum-selection") return t("editor.graphic_arrange_minimum");
  if (error === "nested-extremes") return t("editor.graphic_arrange_nested");
  if (error === "negative-space") return t("editor.graphic_arrange_negative");
  return t("editor.graphic_arrange_bounds");
}

export function GraphicArrangementPanel({
  graphic,
  selectedIds,
  disabled,
  onArrange,
}: {
  readonly graphic: contentGraphic.GraphicContentV2;
  readonly selectedIds: readonly string[];
  readonly disabled: boolean;
  readonly onArrange: (command: GraphicArrangementCommand) => contentGraphic.GraphicArrangementError | null;
}) {
  const editor = useGraphicEditor();
  const [error, setError] = useState<contentGraphic.GraphicArrangementError | null>(null);
  const alignments: readonly {
    readonly command: contentGraphic.GraphicAlignmentCommand;
    readonly label: string;
  }[] = [
    { command: "left", label: t("editor.graphic_object_align_left") },
    { command: "center-x", label: t("editor.graphic_object_align_center_x") },
    { command: "right", label: t("editor.graphic_object_align_right") },
    { command: "top", label: t("editor.graphic_object_align_top") },
    { command: "center-y", label: t("editor.graphic_object_align_center_y") },
    { command: "bottom", label: t("editor.graphic_object_align_bottom") },
  ];
  const horizontal = contentGraphic.distributeGraphicElements(
    graphic,
    selectedIds,
    "x",
    editor.alignmentTarget,
  );
  const vertical = contentGraphic.distributeGraphicElements(
    graphic,
    selectedIds,
    "y",
    editor.alignmentTarget,
  );
  const run = (command: GraphicArrangementCommand) => {
    setError(onArrange(command));
  };
  return (
    <section
      data-graphic-arrangement
      className="flex flex-col gap-3 border-t border-line pt-3"
      aria-label={t("editor.graphic_arrangement")}
    >
      <h3 className="text-sm font-semibold text-ink">{t("editor.graphic_arrangement")}</h3>
      <label className="flex flex-col gap-1 text-xs text-ink-muted">
        {t("editor.graphic_arrangement_target")}
        <select
          aria-label={t("editor.graphic_arrangement_target")}
          data-graphic-arrangement-target
          value={editor.alignmentTarget}
          onChange={(event) => editor.setAlignmentTarget(event.target.value as contentGraphic.GraphicArrangementTarget)}
          className="min-h-11 rounded-control border border-line-strong bg-surface px-2 py-2 text-sm text-ink"
        >
          <option value="slide">{t("editor.graphic_arrangement_slide")}</option>
          <option value="selection">{t("editor.graphic_arrangement_selection")}</option>
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        {alignments.map(({ command, label }) => (
          <Button
            key={command}
            type="button"
            variant="outline"
            size="sm"
            data-graphic-align={command}
            disabled={disabled || selectedIds.length === 0}
            onClick={() => run({ kind: "align", command })}
          >
            {label}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {(["x", "y"] as const).map((axis) => {
          const result = axis === "x" ? horizontal : vertical;
          return (
            <div key={axis} className="flex flex-col gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-graphic-distribute={axis}
                disabled={disabled || !result.ok}
                title={!result.ok ? errorMessage(result.error) : undefined}
                onClick={() => run({ kind: "distribute", axis })}
              >
                {axis === "x"
                  ? t("editor.graphic_distribute_horizontal")
                  : t("editor.graphic_distribute_vertical")}
              </Button>
              {!result.ok ? (
                <p role="note" data-graphic-distribution-error={axis} className="text-xs text-ink-muted">
                  {errorMessage(result.error)}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
      {error ? <p role="alert" data-graphic-arrange-error className="text-sm text-danger">{errorMessage(error)}</p> : null}
      <Button
        type="button"
        variant={editor.magnetismEnabled ? "primary" : "outline"}
        size="sm"
        data-graphic-magnetism-toggle
        aria-pressed={editor.magnetismEnabled}
        onClick={() => editor.setMagnetismEnabled(!editor.magnetismEnabled)}
      >
        {editor.magnetismEnabled
          ? t("editor.graphic_magnetism_disable")
          : t("editor.graphic_magnetism_enable")}
      </Button>
    </section>
  );
}
