import { useMemo } from "react";
import { contentDataFromGraphic, t } from "@slide-solution/shared";
import {
  CONTENT_COMPOSITION_LAYOUTS,
  createContentComposition,
  type ContentCompositionLayout,
} from "@slide-solution/shared/authoring";
import { Button } from "@slide-solution/ui";
import { GraphicContentView } from "./GraphicContentView";

const LAYOUT_LABEL_KEYS = {
  "title-content": "editor.content_layout_title_content",
  "title-subtitle": "editor.content_layout_title_subtitle",
  blank: "editor.content_layout_blank",
  "text-image": "editor.content_layout_text_image",
  quote: "editor.content_layout_quote",
} as const;

const LEGACY_PRESET_SELECTORS: Readonly<Record<ContentCompositionLayout, string>> = {
  "title-content": "title-content",
  "title-subtitle": "title",
  blank: "blank",
  "text-image": "text-image",
  quote: "quote",
};

export function ContentLayoutPicker({
  disabled = false,
  pending = false,
  onBack,
  onSelect,
}: {
  readonly disabled?: boolean;
  readonly pending?: boolean;
  readonly onBack: () => void;
  readonly onSelect: (layout: ContentCompositionLayout) => void;
}) {
  const items = useMemo(() => CONTENT_COMPOSITION_LAYOUTS.map((layout) => ({
    layout,
    data: contentDataFromGraphic(createContentComposition(layout, {
      createId: (role) => `preview-${layout}-${role}`,
    })),
  })), []);

  return (
    <div className="flex flex-col gap-4" data-content-layout-picker>
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-ink">{t("editor.content_layouts_title")}</h3>
          <p className="mt-1 text-sm text-ink-muted">{t("editor.content_layouts_note")}</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onBack} disabled={pending}>
          {t("editor.graphic_back")}
        </Button>
      </div>
      {disabled && <p role="note" className="text-sm text-warning">{t("editor.content_creation_activation_required")}</p>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map(({ layout, data }) => (
          <div key={layout} className="flex flex-col gap-2 rounded-card border border-line bg-surface p-3">
            <div aria-hidden="true" className="pointer-events-none aspect-video w-full overflow-hidden rounded-control border border-line">
              <GraphicContentView
                data={data}
                slideId={`preview-${layout}`}
                surface="thumbnail"
                className="h-full w-full"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              data-content-layout={layout}
              data-graphic-preset={LEGACY_PRESET_SELECTORS[layout]}
              disabled={disabled || pending}
              onClick={() => onSelect(layout)}
            >
              {t(LAYOUT_LABEL_KEYS[layout])}
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
