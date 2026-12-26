import type { GraphicContentDocument } from "./document";

type GraphicText = Extract<GraphicContentDocument["elements"][string], { kind: "text" }>;

function elementPlainText(element: GraphicText): string {
  return element.paragraphs
    .map((paragraph) => paragraph.segments.map((segment) => segment.text).join(""))
    .join("\n");
}

export function extractPlainText(graphic: GraphicContentDocument): string {
  const order = graphic.schemaVersion === 2 ? graphic.readingOrder : graphic.elementOrder;
  return order
    .map((id) => graphic.elements[id])
    .filter((element): element is GraphicText => element?.kind === "text")
    .map(elementPlainText)
    .join("\n");
}
