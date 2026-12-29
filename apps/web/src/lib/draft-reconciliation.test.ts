import { describe, expect, it } from "vitest";
import { decideReconciliation, type ReconciliationInput } from "./draft-reconciliation";

describe("decideReconciliation", () => {
  it("returns slide_gone when the server read is null", () => {
    const input: ReconciliationInput = {
      wanted: "wanted-value",
      sent: { value: "sent-value", version: 3 },
      confirmed: { value: "confirmed-value", version: 2 },
      server: null,
    };
    expect(decideReconciliation(input)).toEqual({ kind: "slide_gone" });
  });

  it("case 1: returns confirm_wanted when server matches wanted", () => {
    const input: ReconciliationInput = {
      wanted: "wanted-value",
      sent: { value: "sent-value", version: 3 },
      confirmed: { value: "confirmed-value", version: 2 },
      server: { value: "wanted-value", version: 5 },
    };
    expect(decideReconciliation(input)).toEqual({ kind: "confirm_wanted" });
  });

  it("case 1 takes priority over case 3 when wanted equals sent", () => {
    const input: ReconciliationInput = {
      wanted: "same-value",
      sent: { value: "same-value", version: 3 },
      confirmed: { value: "old-value", version: 2 },
      server: { value: "same-value", version: 4 },
    };
    expect(decideReconciliation(input)).toEqual({ kind: "confirm_wanted" });
  });

  it("case 2: returns resend when server matches confirmed at the same version", () => {
    const input: ReconciliationInput = {
      wanted: "wanted-value",
      sent: { value: "sent-value", version: 3 },
      confirmed: { value: "confirmed-value", version: 2 },
      server: { value: "confirmed-value", version: 2 },
    };
    expect(decideReconciliation(input)).toEqual({ kind: "resend" });
  });

  it("case 2 does not trigger when server version differs from confirmed", () => {
    const input: ReconciliationInput = {
      wanted: "wanted-value",
      sent: { value: "sent-value", version: 3 },
      confirmed: { value: "confirmed-value", version: 2 },
      server: { value: "confirmed-value", version: 3 },
    };
    // server.value === confirmed.value but version changed -> not case 2
    // server.value !== sent.value -> not case 3
    expect(decideReconciliation(input)).toEqual({ kind: "flag_conflict" });
  });

  it("case 3: returns adopt_and_resend when server matches sent at version + 1", () => {
    const input: ReconciliationInput = {
      wanted: "wanted-value",
      sent: { value: "sent-value", version: 3 },
      confirmed: { value: "confirmed-value", version: 2 },
      server: { value: "sent-value", version: 4 },
    };
    expect(decideReconciliation(input)).toEqual({ kind: "adopt_and_resend" });
  });

  it("case 3 does not trigger when sent.value is null", () => {
    const input: ReconciliationInput = {
      wanted: "wanted-value",
      sent: { value: null, version: 3 },
      confirmed: { value: "confirmed-value", version: 2 },
      server: { value: "some-value", version: 4 },
    };
    expect(decideReconciliation(input)).toEqual({ kind: "flag_conflict" });
  });

  it("case 3 does not trigger when server version is not exactly sent + 1", () => {
    const input: ReconciliationInput = {
      wanted: "wanted-value",
      sent: { value: "sent-value", version: 3 },
      confirmed: { value: "confirmed-value", version: 2 },
      server: { value: "sent-value", version: 5 },
    };
    expect(decideReconciliation(input)).toEqual({ kind: "flag_conflict" });
  });

  it("case 4: returns flag_conflict for concurrent modification", () => {
    const input: ReconciliationInput = {
      wanted: "wanted-value",
      sent: { value: "sent-value", version: 3 },
      confirmed: { value: "confirmed-value", version: 2 },
      server: { value: "other-value", version: 7 },
    };
    expect(decideReconciliation(input)).toEqual({ kind: "flag_conflict" });
  });

  it("case 4: returns flag_conflict when server matches sent but at wrong version", () => {
    const input: ReconciliationInput = {
      wanted: "wanted-value",
      sent: { value: "sent-value", version: 3 },
      confirmed: { value: "confirmed-value", version: 2 },
      server: { value: "sent-value", version: 3 },
    };
    expect(decideReconciliation(input)).toEqual({ kind: "flag_conflict" });
  });

  it("case 4: returns flag_conflict when nothing matches", () => {
    const input: ReconciliationInput = {
      wanted: "aaa",
      sent: { value: "bbb", version: 1 },
      confirmed: { value: "ccc", version: 0 },
      server: { value: "ddd", version: 99 },
    };
    expect(decideReconciliation(input)).toEqual({ kind: "flag_conflict" });
  });

  it("handles empty string values correctly", () => {
    const input: ReconciliationInput = {
      wanted: "",
      sent: { value: "", version: 0 },
      confirmed: { value: "", version: 0 },
      server: { value: "", version: 0 },
    };
    // server === wanted (both "") -> case 1
    expect(decideReconciliation(input)).toEqual({ kind: "confirm_wanted" });
  });
});
