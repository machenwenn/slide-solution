import { contentGraphic } from "@slide-solution/shared";

export function contentMediaWritesRequired(
  graphic: contentGraphic.GraphicContentDocument | null,
): boolean {
  if (!graphic) return false;
  return graphic.schemaVersion === 1 || contentGraphic.graphicMediaReferences(graphic).length > 0;
}

export function effectiveContentWritesEnabled(
  graphic: contentGraphic.GraphicContentDocument | null,
  contentEnabled: boolean,
  mediaEnabled: boolean,
): boolean {
  return contentEnabled && (!contentMediaWritesRequired(graphic) || mediaEnabled);
}
