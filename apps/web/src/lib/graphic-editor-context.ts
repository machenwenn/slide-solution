import { createContext, useContext } from "react";
import { t, type contentGraphic } from "@slide-solution/shared";
import type { MediaPickerCapabilities } from "@/components/media-picker/types";

export interface GraphicEditorContextValue {
  readonly slideId: string | null;
  readonly writesEnabled: boolean;
  readonly version2WritesEnabled: boolean;
  readonly selectedElementId: string | null;
  readonly editingElementId: string | null;
  readonly selectElement: (id: string | null) => void;
  readonly editElement: (id: string | null) => void;
  readonly trackOperation: <T>(promise: Promise<T>) => Promise<T | null>;
  readonly openProperties: () => void;
  readonly mediaCapabilities: MediaPickerCapabilities;
  readonly openImagePicker: (elementId: string) => void;
  readonly registerImagePicker: (elementId: string, open: () => void) => () => void;
  /** True while a layer above the editor (grid view, higher dialog) owns
   *  input: the fixed gesture portal must not capture clicks or focus. */
  readonly suspended?: boolean;
}

export const GraphicEditorContext = createContext<GraphicEditorContextValue | null>(null);

export function useGraphicEditor(): GraphicEditorContextValue {
  const context = useContext(GraphicEditorContext);
  if (!context) throw new Error("useGraphicEditor must be used within GraphicEditorContext");
  return context;
}

export function graphicRoleName(role: contentGraphic.GraphicElement["role"]): string {
  if (role === "title") return t("editor.graphic_role_title");
  if (role === "subtitle") return t("editor.graphic_role_subtitle");
  if (role === "text") return t("editor.graphic_role_text");
  if (role === "quote") return t("editor.graphic_role_quote");
  if (role === "attribution") return t("editor.graphic_role_attribution");
  return t("editor.graphic_role_image");
}
