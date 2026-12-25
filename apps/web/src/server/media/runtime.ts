import { getMediaConfig } from "./config";
import { MediaDerivativeService } from "./derivative-service";
import { MediaImportService } from "./import-service";
import { MediaServiceError, type MediaServiceErrorCode } from "./lifecycle";
import { PrismaMediaImportStore } from "./prisma-import-store";
import { MediaStorage } from "./storage";

let service: MediaImportService | null = null;
let serviceKey = "";
let derivativeService: MediaDerivativeService | null = null;
let derivativeServiceKey = "";

export function getMediaImportService(): MediaImportService {
  const config = getMediaConfig();
  const key = JSON.stringify(config);
  if (!service || serviceKey !== key) {
    if (!config.storageDir) {
      throw new MediaServiceError("MEDIA_STORAGE_UNAVAILABLE", "Media storage is not configured");
    }
    service = new MediaImportService(
      new PrismaMediaImportStore(),
      new MediaStorage(config.storageDir),
      config,
    );
    serviceKey = key;
  }
  return service;
}

export function getMediaDerivativeService(): MediaDerivativeService {
  const config = getMediaConfig();
  const key = JSON.stringify(config);
  if (!derivativeService || derivativeServiceKey !== key) {
    if (!config.storageDir) {
      throw new MediaServiceError("MEDIA_STORAGE_UNAVAILABLE", "Media storage is not configured");
    }
    derivativeService = new MediaDerivativeService(config);
    derivativeServiceKey = key;
  }
  return derivativeService;
}

const statuses: Partial<Record<MediaServiceErrorCode, number>> = {
  MEDIA_NOT_FOUND: 404,
  MEDIA_NOT_READY: 409,
  MEDIA_INCOMPLETE: 409,
  MEDIA_INVALID_INPUT: 400,
  MEDIA_UNSUPPORTED_FORMAT: 415,
  MEDIA_ANIMATED: 415,
  MEDIA_ANIMATION_FRAMES_EXCEEDED: 413,
  MEDIA_TOO_LARGE: 413,
  MEDIA_PIXELS_EXCEEDED: 413,
  MEDIA_QUOTA_EXCEEDED: 507,
  MEDIA_OPERATION_CONFLICT: 409,
  MEDIA_IMPORT_IN_PROGRESS: 409,
  MEDIA_IMPORT_FAILED: 500,
  MEDIA_DECODE_FAILED: 415,
  MEDIA_STORAGE_UNAVAILABLE: 503,
  MEDIA_STORAGE_CONFLICT: 409,
  MEDIA_API_DISABLED: 404,
  METHOD_NOT_ALLOWED: 405,
};

export function mediaErrorResponse(error: unknown): Response {
  if (error instanceof MediaServiceError) {
    return Response.json(
      { error: { code: error.code, message: error.message } },
      { status: statuses[error.code] ?? 500 },
    );
  }
  return Response.json(
    { error: { code: "MEDIA_IMPORT_FAILED", message: "Media import failed" } },
    { status: 500 },
  );
}
