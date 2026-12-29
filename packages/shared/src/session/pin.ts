export const PIN_LENGTH = 6;

/** A game PIN is exactly 6 ASCII digits (leading zeros allowed). */
export function isValidPin(value: string): boolean {
  return new RegExp(`^[0-9]{${PIN_LENGTH}}$`).test(value);
}

/**
 * Prefill rule for ?pin= entry points (e.g. /play?pin=...): only a value made
 * of exactly 6 ASCII digits is prefilled (leading zero preserved). Any other
 * value — wrong length, non-digits, empty, missing param — yields an empty
 * field, with no 404 and no forced redirect. `searchParams.get()` returns the
 * first value, so repeated/encoded params have one deterministic reading.
 * Server-side join validation stays authoritative.
 */
export function pinFromSearchParam(raw: string | null): string {
  return raw !== null && isValidPin(raw) ? raw : "";
}
