import { graphicContentV2Schema, type GraphicContentV2 } from "./document-v2";
import { graphicPaintOrder } from "./order";
import { graphicContentV1Schema, type GraphicContentV1 } from "./schema";

export function convertGraphicV1ToV2(graphic: GraphicContentV1): GraphicContentV2 {
  const current = graphicContentV1Schema.parse(graphic);
  const quote = Object.values(current.elements).find(
    (element) => element.kind === "text" && element.role === "quote",
  );
  const attribution = Object.values(current.elements).find(
    (element) => element.kind === "text" && element.role === "attribution",
  );
  const elements = Object.fromEntries(
    Object.entries(current.elements).map(([id, element]) => {
      const linkedQuote = current.preset === "quote" &&
        element.kind === "text" &&
        element.role === "quote" &&
        quote?.kind === "text" &&
        attribution?.kind === "text"
        ? { linkedQuote: { quoteId: quote.id, attributionId: attribution.id } }
        : {};
      return [id, { ...element, rotation: 0, ...linkedQuote }];
    }),
  );
  return graphicContentV2Schema.parse({
    schemaVersion: 2,
    background: current.background,
    elements,
    elementOrder: graphicPaintOrder(current),
    readingOrder: [...current.elementOrder],
    originPreset: current.preset,
  });
}
