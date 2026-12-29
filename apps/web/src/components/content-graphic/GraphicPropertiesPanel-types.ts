import type { contentGraphic } from "@slide-solution/shared";
import type { useGraphicCommit } from "./useGraphicCommit";

export type GraphicContentDocument = contentGraphic.GraphicContentDocument;
export type GraphicElement = contentGraphic.GraphicElement;
export type GraphicTextElement = contentGraphic.GraphicTextElement;
export type GraphicCommitState = ReturnType<typeof useGraphicCommit>;
export type RectField = "x" | "y" | "width" | "height";
