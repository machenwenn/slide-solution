import { ContentEditorLoader } from "./content-editor-loader";
import { getSlideComponents } from "./index";
import type { SlideComponents } from "./types";

export function getSlideEditorComponents(
  type: string,
): Pick<SlideComponents, "editor"> | undefined {
  if (type === "content") return { editor: ContentEditorLoader };
  const components = getSlideComponents(type);
  if (!components || !("editor" in components)) return undefined;
  return components;
}
