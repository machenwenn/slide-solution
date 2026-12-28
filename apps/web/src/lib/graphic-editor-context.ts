import { createContext, useContext } from "react";
import { t, type ContentReadingReviewReason, type contentGraphic } from "@slide-solution/shared";
import type { MediaPickerCapabilities } from "@/components/media-picker/types";

export interface GraphicSelectionSnapshot {
  readonly slideId: string;
  readonly selectedElementIds: readonly string[];
  readonly primaryElementId: string | null;
  readonly editingElementId: string | null;
}

export interface GraphicElementCommands {
  readonly selectAll: () => void;
  readonly duplicate: () => void;
  readonly remove: () => void;
}

export interface GraphicEditorContextValue {
  readonly slideId: string | null;
  readonly writesEnabled: boolean;
  readonly contentWritesEnabled: boolean;
  readonly mediaWritesEnabled: boolean;
  readonly contentReviewReason?: ContentReadingReviewReason;
  readonly selectedElementId: string | null;
  readonly selectedElementIds: readonly string[];
  readonly primaryElementId: string | null;
  readonly editingElementId: string | null;
  readonly multiSelectMode: boolean;
  readonly alignmentTarget: contentGraphic.GraphicArrangementTarget;
  readonly setAlignmentTarget: (target: contentGraphic.GraphicArrangementTarget) => void;
  readonly magnetismEnabled: boolean;
  readonly setMagnetismEnabled: (enabled: boolean) => void;
  readonly selectElement: (id: string | null, options?: { readonly additive?: boolean }) => void;
  readonly selectElements: (ids: readonly string[], primaryId?: string | null) => void;
  readonly editElement: (id: string | null, options?: { readonly openProperties?: boolean }) => void;
  readonly setMultiSelectMode: (enabled: boolean) => void;
  readonly escapeSelection: () => void;
  readonly selectAllElements: () => void;
  readonly duplicateElements: () => void;
  readonly deleteElements: () => void;
  readonly registerElementCommands: (slideId: string, commands: GraphicElementCommands) => () => void;
  readonly trackOperation: <T>(promise: Promise<T>) => Promise<T | null>;
  readonly openProperties: () => void;
  readonly mediaCapabilities: MediaPickerCapabilities;
  readonly openImagePicker: (elementId: string) => void;
  readonly registerImagePicker: (elementId: string, open: () => void) => () => void;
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
