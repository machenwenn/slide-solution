export interface MediaConfig {
  readonly apiEnabled: boolean;
  readonly storagePersistent: boolean;
  readonly storageDir: string;
  readonly maxInputBytes: number;
  readonly maxInputPixels: number;
  readonly maxAnimationFrames: number;
  readonly maxOutputLongSide: number;
  readonly maxDecodeConcurrency: number;
  readonly maxOwnerBytes: number;
  readonly importWaitMs: number;
  readonly importPollMs: number;
  readonly importStaleMs: number;
  readonly importsPerMinute: number;
}

function integerEnv(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  minimum = 1,
): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`${name} must be an integer greater than or equal to ${minimum}`);
  }
  return value;
}

export function getMediaConfig(env: NodeJS.ProcessEnv = process.env): MediaConfig {
  return {
    apiEnabled: env.MEDIA_API_ENABLED === "true",
    storagePersistent: env.MEDIA_STORAGE_PERSISTENT === "true",
    storageDir: env.MEDIA_STORAGE_DIR ?? "",
    maxInputBytes: integerEnv(env, "MEDIA_MAX_INPUT_BYTES", 10 * 1024 * 1024),
    maxInputPixels: integerEnv(env, "MEDIA_MAX_INPUT_PIXELS", 24_000_000),
    maxAnimationFrames: integerEnv(env, "MEDIA_MAX_ANIMATION_FRAMES", 200),
    maxOutputLongSide: integerEnv(env, "MEDIA_MAX_OUTPUT_LONG_SIDE", 2560),
    maxDecodeConcurrency: integerEnv(env, "MEDIA_MAX_DECODE_CONCURRENCY", 2),
    maxOwnerBytes: integerEnv(env, "MEDIA_MAX_OWNER_BYTES", 1024 * 1024 * 1024),
    importWaitMs: integerEnv(env, "MEDIA_IMPORT_WAIT_MS", 30_000),
    importPollMs: integerEnv(env, "MEDIA_IMPORT_POLL_MS", 50),
    importStaleMs: integerEnv(env, "MEDIA_IMPORT_STALE_MS", 5 * 60_000),
    importsPerMinute: integerEnv(env, "MEDIA_IMPORTS_PER_MINUTE", 30),
  };
}
