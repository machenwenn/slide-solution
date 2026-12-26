import { z } from "zod";
import {
  GraphicValidationError,
  graphicContentV1Schema,
  type GraphicContentV1,
} from "./schema";
import {
  graphicContentV2Schema,
  type GraphicContentV2,
} from "./document-v2";

export const graphicDocumentSchema = z.union([
  graphicContentV1Schema,
  graphicContentV2Schema,
]);

export type GraphicContentDocument = GraphicContentV1 | GraphicContentV2;

export function isGraphicContentV2(
  graphic: GraphicContentDocument,
): graphic is GraphicContentV2 {
  return graphic.schemaVersion === 2;
}

export function validateGraphicDocument(input: unknown): GraphicContentDocument {
  if (
    typeof input === "object" &&
    input !== null &&
    "schemaVersion" in input &&
    input.schemaVersion !== 1 &&
    input.schemaVersion !== 2
  ) {
    throw new GraphicValidationError(
      "UNSUPPORTED_SCHEMA_VERSION",
      "Unsupported graphic schema version; expected version 1 or 2",
    );
  }
  const result = graphicDocumentSchema.safeParse(input);
  if (!result.success) {
    throw new GraphicValidationError(
      "INVALID_GRAPHIC",
      "Invalid graphic document",
      result.error.issues,
    );
  }
  return result.data;
}
