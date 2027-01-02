"use client";

import { contentGraphic, t } from "@slide-solution/shared";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { patchGraphicRects } from "@/lib/graphic-editing";
import { NumberField } from "./NumberField";
import type {
  GraphicContentDocument,
  GraphicElement,
  GraphicCommitState,
  RectField,
} from "./GraphicPropertiesPanel-types";

export function RectFields({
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
      <div className="grid grid-cols-2 gap-4">
        {fields.map((field) => (
          <label key={field.id} className="flex flex-col gap-2 text-xs text-ink-muted">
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
