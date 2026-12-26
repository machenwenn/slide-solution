import { z } from "zod";

export const INPUT_TRANSPORT_MAX_BYTES = 64 * 1024;
export const INPUT_URL_MAX_LENGTH = 8 * 1024;
export const INPUT_ID_MAX_LENGTH = 128;
export const INPUT_OPERATION_KEY_MAX_LENGTH = 128;
export const PRESENTATION_SLIDES_MAX = 1_000;
export const GRAPHIC_JSON_DEPTH_MAX = 16;
export const GRAPHIC_JSON_NODES_MAX = 1_000;

export const opaqueIdSchema = z.string().min(1).max(INPUT_ID_MAX_LENGTH);
export const operationKeySchema = z.string().min(1).max(INPUT_OPERATION_KEY_MAX_LENGTH);
export const presentationSlideIdsSchema = z
  .array(opaqueIdSchema)
  .max(PRESENTATION_SLIDES_MAX);
