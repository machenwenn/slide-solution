import { z } from "zod";
import { INPUT_ID_MAX_LENGTH } from "../protocol/input-limits";

export type AssetId = string;

export const assetIdSchema = z
  .string()
  .min(1)
  .max(INPUT_ID_MAX_LENGTH)
  .refine((value) => !value.includes("://") && !value.startsWith("/") && !/^(data|blob):/.test(value), {
    error: "Asset reference must be a stable id, not a URL, path or inline data",
  });
