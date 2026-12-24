import { z } from "zod";

export type AssetId = string;

export const assetIdSchema = z
  .string()
  .min(1)
  .refine((value) => !value.includes("://") && !value.startsWith("/") && !/^(data|blob):/.test(value), {
    message: "Asset reference must be a stable id, not a URL, path or inline data",
  });
