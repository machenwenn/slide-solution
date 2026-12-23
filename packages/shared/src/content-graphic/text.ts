import type { GraphicContentV1, GraphicTextElement } from "./schema";

function elementPlainText(element: GraphicTextElement): string {
  return element.paragraphs
    .map((paragraph) => paragraph.segments.map((segment) => segment.text).join(""))
    .join("\n");
}

export function extractPlainText(graphic: GraphicContentV1): string {
  return graphic.elementOrder
    .map((id) => graphic.elements[id])
    .filter((element): element is GraphicTextElement => element?.kind === "text")
    .map(elementPlainText)
    .join("\n");
}
