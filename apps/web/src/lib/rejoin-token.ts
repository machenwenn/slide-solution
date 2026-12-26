export interface RejoinTokenStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function storeRotatedRejoinToken(
  storage: RejoinTokenStorage,
  key: string,
  attemptedToken: string,
  rotatedToken: string,
): void {
  const current = storage.getItem(key);
  if (current === null || current === attemptedToken) {
    storage.setItem(key, rotatedToken);
  }
}

export function clearRejoinTokenIfCurrent(
  storage: RejoinTokenStorage,
  key: string,
  attemptedToken: string,
): void {
  if (storage.getItem(key) === attemptedToken) storage.removeItem(key);
}
