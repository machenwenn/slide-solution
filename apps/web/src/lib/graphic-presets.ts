import {
  contentDataFromGraphic,
  contentGraphic,
  convertLegacyContentToGraphic,
  t,
  type ContentSlideData,
} from "@slide-solution/shared";

export const GRAPHIC_PRESETS = ["title", "text-image", "quote"] as const;
export type LocalGraphicPreset = (typeof GRAPHIC_PRESETS)[number];

function localizedLabels() {
  return {
    title: t("editor.graphic_label_title"),
    subtitle: t("editor.graphic_label_subtitle"),
    text: t("editor.graphic_label_text"),
    quote: t("editor.graphic_label_quote"),
    attribution: t("editor.graphic_label_attribution"),
    imageAlt: t("editor.graphic_label_image_alt"),
  };
}

export function createLocalizedGraphicData(
  preset: LocalGraphicPreset,
  createId: () => string = () => crypto.randomUUID(),
): ContentSlideData {
  const graphic = contentGraphic.createGraphicPreset(preset, {
    labels: localizedLabels(),
    createId: (role) => `${role}-${createId()}`,
  });
  return contentDataFromGraphic(graphic);
}

export function convertLocalizedLegacyContent(
  data: ContentSlideData,
  imageId: string | null,
  preset: LocalGraphicPreset,
): { data: ContentSlideData; imageId: string | null } {
  return convertLegacyContentToGraphic(data, imageId, preset, {
    createId: (role) => `${role}-${crypto.randomUUID()}`,
    imageAlt: data.title,
  });
}

export function graphicPresetName(preset: LocalGraphicPreset): string {
  if (preset === "title") return t("editor.graphic_preset_title");
  if (preset === "text-image") return t("editor.graphic_preset_text_image");
  return t("editor.graphic_preset_quote");
}
