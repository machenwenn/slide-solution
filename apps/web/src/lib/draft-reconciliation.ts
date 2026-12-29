/**
 * Pure decision matrix for indeterminate write-outcome reconciliation.
 *
 * When a mutation response is lost, the server may or may not have applied
 * the write. Given the WANTED value (current draft), the SENT context
 * (memorized in-flight send), the last CONFIRMED value, and a fresh SERVER
 * read, this module decides what to do — without any side effects.
 *
 * The four cases:
 * 1. server === WANTED              -> confirm the wanted value (confirm_wanted)
 * 2. server === CONFIRMED (same v)  -> our send did not land: resend (resend)
 * 3. server === SENT (version + 1)  -> our send landed: adopt + resend (adopt_and_resend)
 * 4. anything else                  -> concurrent modification or impossible
 *                                      attribution: flag conflict (flag_conflict)
 * 5. server === null                -> slide gone server-side (slide_gone)
 */

export type ReconciliationDecision =
  | { kind: "confirm_wanted" }
  | { kind: "resend" }
  | { kind: "adopt_and_resend" }
  | { kind: "flag_conflict" }
  | { kind: "slide_gone" };

export interface ReconciliationInput {
  /** Current draft value, canonically compared. */
  wanted: string;
  /** Memorized in-flight send context. */
  sent: { value: string | null; version: number };
  /** Last confirmed value and version. */
  confirmed: { value: string; version: number };
  /** Fresh server read, or null when the slide is gone server-side. */
  server: { value: string; version: number } | null;
}

export function decideReconciliation(input: ReconciliationInput): ReconciliationDecision {
  const { wanted, sent, confirmed, server } = input;

  if (server === null) {
    return { kind: "slide_gone" };
  }

  // Case 1: the server already holds what the user wants.
  if (server.value === wanted) {
    return { kind: "confirm_wanted" };
  }

  // Case 2: nothing new landed — the server still matches the last
  // confirmed value at the same version. Our send did not land.
  if (server.value === confirmed.value && server.version === confirmed.version) {
    return { kind: "resend" };
  }

  // Case 3: our send landed — the server matches the sent value at exactly
  // sent version + 1. Adopt it as confirmed, then resend the wanted value.
  if (sent.value !== null && server.value === sent.value && server.version === sent.version + 1) {
    return { kind: "adopt_and_resend" };
  }

  // Case 4: concurrent modification or impossible attribution.
  return { kind: "flag_conflict" };
}
