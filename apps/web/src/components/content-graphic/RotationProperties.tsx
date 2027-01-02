"use client";

import { contentGraphic, t } from "@slide-solution/shared";
import { Button } from "@slide-solution/ui";
import { useDeckDraft } from "@/lib/deck-draft-context";
import { NumberField } from "./NumberField";
import type { GraphicCommitState } from "./GraphicPropertiesPanel-types";

export function RotationProperties({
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
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-2 text-xs text-ink-muted">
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
