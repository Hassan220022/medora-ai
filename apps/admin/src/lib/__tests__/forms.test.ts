import { describe, expect, it } from "vitest";
import { DecisionInputSchema, DeletionActionInputSchema } from "../types";

describe("DecisionInputSchema", () => {
  it("accepts a valid approve with expiry", () => {
    const result = DecisionInputSchema.safeParse({
      action: "approve",
      reason: "Register entry confirmed.",
      expiresAt: "2027-12-15T23:59:59.000Z",
    });
    expect(result.success).toBe(true);
  });

  it.each(["reject", "expire", "revoke"] as const)("accepts valid %s without expiry", (action) => {
    expect(DecisionInputSchema.safeParse({ action, reason: "Documented reason." }).success).toBe(
      true,
    );
  });

  it("trims the reason", () => {
    const result = DecisionInputSchema.safeParse({ action: "reject", reason: "  No match.  " });
    expect(result.success && result.data.reason).toBe("No match.");
  });

  it.each(["", "ab", "   ", " a "])("rejects short/blank reason %j", (reason) => {
    expect(DecisionInputSchema.safeParse({ action: "reject", reason }).success).toBe(false);
  });

  it("rejects a reason over 1000 characters", () => {
    expect(
      DecisionInputSchema.safeParse({ action: "reject", reason: "x".repeat(1001) }).success,
    ).toBe(false);
  });

  it.each(["delete", "APPROVE", "", "pending", undefined, null])(
    "rejects bad action %j",
    (action) => {
      expect(DecisionInputSchema.safeParse({ action, reason: "Valid reason." }).success).toBe(
        false,
      );
    },
  );

  it("rejects missing reason", () => {
    expect(DecisionInputSchema.safeParse({ action: "approve" }).success).toBe(false);
  });
});

describe("DeletionActionInputSchema", () => {
  it.each(["start", "complete", "reject", "legal_hold"] as const)(
    "accepts valid %s with a note",
    (action) => {
      expect(
        DeletionActionInputSchema.safeParse({ action, note: "Handled per policy." }).success,
      ).toBe(true);
    },
  );

  it.each(["", "ab", "   "])("rejects short/blank note %j", (note) => {
    expect(DeletionActionInputSchema.safeParse({ action: "start", note }).success).toBe(false);
  });

  it("rejects a note over 1000 characters", () => {
    expect(
      DeletionActionInputSchema.safeParse({ action: "start", note: "x".repeat(1001) }).success,
    ).toBe(false);
  });

  it.each(["delete", "pause", "LEGAL_HOLD", "", undefined, null])(
    "rejects bad action %j",
    (action) => {
      expect(DeletionActionInputSchema.safeParse({ action, note: "Valid note." }).success).toBe(
        false,
      );
    },
  );

  it("rejects missing note", () => {
    expect(DeletionActionInputSchema.safeParse({ action: "complete" }).success).toBe(false);
  });
});
