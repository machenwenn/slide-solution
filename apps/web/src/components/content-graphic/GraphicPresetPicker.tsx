"use client";

import { useMemo } from "react";
import { t, type ContentSlideData } from "@slide-solution/shared";
import { Button } from "@slide-solution/ui";
import {
  convertLocalizedLegacyContent,
  createLocalizedBlankGraphicData,
  createLocalizedGraphicData,
  GRAPHIC_PRESETS,
  graphicPresetName,
  type GraphicPresetChoice,
} from "@/lib/graphic-presets";
import { GraphicContentView } from "./GraphicContentView";

interface GraphicPresetPickerProps {
  readonly mode: "create" | "convert";
  readonly legacyData?: ContentSlideData;
  readonly legacyImageId?: string | null;
  readonly disabled?: boolean;
  readonly pending?: boolean;
  readonly version2WritesEnabled?: boolean;
  readonly onBack: () => void;
  readonly onSelect: (preset: GraphicPresetChoice, data: ContentSlideData, imageId: string | null) => void;
}

export function GraphicPresetPicker({
  mode,
  legacyData,
  legacyImageId = null,
  disabled = false,
  pending = false,
  version2WritesEnabled = false,
  onBack,
  onSelect,
}: GraphicPresetPickerProps) {
  const items = useMemo(() => GRAPHIC_PRESETS.map((preset, presetIndex) => {
    if (mode === "create") {
      let id = presetIndex * 10;
      return {
        preset,
        data: createLocalizedGraphicData(preset, () => `preview-${id++}`),
        imageId: null,
        incompatible: false,
      };
    }
    const incompatible = !!legacyImageId && preset !== "text-image";
    if (incompatible || !legacyData) {
      return { preset, data: null, imageId: legacyImageId, incompatible };
    }
    try {
      const converted = convertLocalizedLegacyContent(legacyData, legacyImageId, preset);
      return { preset, data: converted.data, imageId: converted.imageId, incompatible: false };
    } catch {
      return { preset, data: null, imageId: legacyImageId, incompatible: true };
    }
  }), [mode, legacyData, legacyImageId]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-ink">{t("editor.graphic_models_title")}</h3>
          <p className="mt-1 text-sm text-ink-muted">
            {mode === "create" ? t("editor.graphic_empty_image_allowed") : t("editor.graphic_conversion_note")}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onBack} disabled={pending}>
          {t("editor.graphic_back")}
        </Button>
      </div>
      {disabled && <p role="note" className="text-sm text-warning">{t("editor.graphic_activation_required")}</p>}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {items.map((item) => (
          <div key={item.preset} className="flex flex-col gap-2 rounded-card border border-line bg-surface p-3">
            <div className="pointer-events-none aspect-video w-full overflow-hidden rounded-control border border-line">
              {item.data && <GraphicContentView data={item.data} imageId={item.imageId} slideId={`preview-${item.preset}`} surface="thumbnail" className="h-full w-full" />}
            </div>
            <Button
              type="button"
              variant="outline"
              data-graphic-preset={item.preset}
              disabled={disabled || pending || item.incompatible || !item.data}
              onClick={() => {
                if (mode === "create") {
                  onSelect(item.preset, createLocalizedGraphicData(item.preset), null);
                } else if (item.data) {
                  onSelect(item.preset, item.data, item.imageId);
                }
              }}
            >
              {graphicPresetName(item.preset)}
            </Button>
            {item.incompatible && (
              <p className="text-xs text-ink-muted">{t("editor.graphic_conversion_image_incompatible")}</p>
            )}
          </div>
        ))}
      </div>
      {mode === "create" && (
        <div className="flex flex-col gap-2 rounded-card border border-line bg-surface p-3">
          <div>
            <h4 className="font-medium text-ink">{t("editor.graphic_blank_composition")}</h4>
            <p className="mt-1 text-sm text-ink-muted">{t("editor.graphic_blank_composition_note")}</p>
          </div>
          <Button
            type="button"
            variant="outline"
            data-graphic-preset="blank"
            disabled={disabled || pending || !version2WritesEnabled}
            onClick={() => onSelect("blank", createLocalizedBlankGraphicData(), null)}
          >
            {t("editor.graphic_blank_composition")}
          </Button>
          {!version2WritesEnabled && (
            <p role="note" className="text-xs text-ink-muted">{t("editor.graphic_v2_activation_required")}</p>
          )}
        </div>
      )}
    </div>
  );
}
