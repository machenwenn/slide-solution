import { createContext, useContext } from "react";
import { t, type contentGraphic } from "@slide-solution/shared";

export interface GraphicEditorContextValue {
  readonly slideId: string | null;
  readonly writesEnabled: boolean;
  readonly selectedElementId: string | null;
  readonly editingElementId: string | null;
  readonly overflowIds: readonly string[];
  readonly selectElement: (id: string | null) => void;
  readonly editElement: (id: string | null) => void;
  readonly setOverflowIds: (ids: readonly string[]) => void;
  readonly openProperties: () => void;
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
