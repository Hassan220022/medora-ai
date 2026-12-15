import { describe, expect, it } from "vitest";
import type { VerificationStatus } from "../types";
import {
  allowedActions,
  canTransition,
  noActionExplanation,
  resultingStatus,
  validateDecision,
  type DecisionAction,
} from "../verification-state";

const ALL_STATUSES: VerificationStatus[] = [
  "not_submitted",
  "pending",
  "verified",
  "rejected",
  "expired",
  "revoked",
];
const ALL_ACTIONS: DecisionAction[] = ["approve", "reject", "expire", "revoke"];

// The complete transition matrix: every status x action pair is asserted.
const EXPECTED: Record<VerificationStatus, DecisionAction[]> = {
  not_submitted: [],
  pending: ["approve", "reject"],
  verified: ["expire", "revoke"],
  rejected: [],
  expired: ["approve", "revoke"],
  revoked: [],
};

describe("allowedActions / canTransition", () => {
  it.each(ALL_STATUSES)("allowedActions(%s) matches the state machine", (status) => {
    expect([...allowedActions(status)]).toEqual(EXPECTED[status]);
  });

  it.each(
    ALL_STATUSES.flatMap((status) => ALL_ACTIONS.map((action) => [status, action] as const)),
  )("canTransition(%s, %s)", (status, action) => {
    expect(canTransition(status, action)).toBe(EXPECTED[status].includes(action));
  });

  it("rejected has no in-place approve (re-submission creates a new pending request)", () => {
    expect(canTransition("rejected", "approve")).toBe(false);
    expect(noActionExplanation("rejected")).toMatch(/re-submit/);
  });

  it("revoked and not_submitted are terminal with explanations", () => {
    expect(noActionExplanation("revoked")).toMatch(/terminal/);
    expect(noActionExplanation("not_submitted")).toMatch(/Nothing has been submitted/);
    expect(noActionExplanation("pending")).toBeNull();
    expect(noActionExplanation("verified")).toBeNull();
    expect(noActionExplanation("expired")).toBeNull();
  });
});

describe("resultingStatus", () => {
  it.each([
    ["approve", "verified"],
    ["reject", "rejected"],
    ["expire", "expired"],
    ["revoke", "revoked"],
  ] as const)("%s -> %s", (action, status) => {
    expect(resultingStatus(action)).toBe(status);
  });
});

describe("validateDecision", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  const future = "2027-12-15T00:00:00Z";
  const past = "2026-12-14T00:00:00Z";
  const reason = "Register entry confirmed with issuing authority.";

  it("accepts approve with reason and future expiry (pending and expired)", () => {
    expect(validateDecision("pending", { action: "approve", reason, expiresAt: future }, now)).toBeNull();
    expect(validateDecision("expired", { action: "approve", reason, expiresAt: future }, now)).toBeNull();
  });

  it("accepts reject/expire/revoke with a reason and no expiry", () => {
    expect(validateDecision("pending", { action: "reject", reason }, now)).toBeNull();
    expect(validateDecision("verified", { action: "expire", reason }, now)).toBeNull();
    expect(validateDecision("verified", { action: "revoke", reason }, now)).toBeNull();
    expect(validateDecision("expired", { action: "revoke", reason }, now)).toBeNull();
  });

  it.each(ALL_ACTIONS)("requires a reason for %s", (action) => {
    const status: VerificationStatus =
      action === "approve" || action === "reject" ? "pending" : "verified";
    const input = { action, reason: "", expiresAt: action === "approve" ? future : undefined };
    expect(validateDecision(status, input, now)).toMatch(/reason/i);
    expect(validateDecision(status, { ...input, reason: "ab" }, now)).toMatch(/reason/i);
    expect(validateDecision(status, { ...input, reason: "   " }, now)).toMatch(/reason/i);
  });

  it("requires expiresAt for approve", () => {
    expect(validateDecision("pending", { action: "approve", reason }, now)).toMatch(/expiry/i);
    expect(
      validateDecision("pending", { action: "approve", reason, expiresAt: "" }, now),
    ).toMatch(/expiry/i);
    expect(
      validateDecision("pending", { action: "approve", reason, expiresAt: "  " }, now),
    ).toMatch(/expiry/i);
  });

  it("rejects past, present and invalid expiry dates for approve", () => {
    expect(
      validateDecision("pending", { action: "approve", reason, expiresAt: past }, now),
    ).toMatch(/future/i);
    expect(
      validateDecision("pending", { action: "approve", reason, expiresAt: now.toISOString() }, now),
    ).toMatch(/future/i);
    expect(
      validateDecision("pending", { action: "approve", reason, expiresAt: "not-a-date" }, now),
    ).toMatch(/valid date/i);
  });

  it("rejects expiresAt on non-approve actions", () => {
    expect(
      validateDecision("pending", { action: "reject", reason, expiresAt: future }, now),
    ).toMatch(/only applies/i);
    expect(
      validateDecision("verified", { action: "revoke", reason, expiresAt: future }, now),
    ).toMatch(/only applies/i);
  });

  it.each(
    ALL_STATUSES.flatMap((status) =>
      ALL_ACTIONS.filter((action) => !EXPECTED[status].includes(action)).map(
        (action) => [status, action] as const,
      ),
    ),
  )("denies %s + %s even with a valid reason/expiry", (status, action) => {
    const error = validateDecision(
      status,
      { action, reason, expiresAt: action === "approve" ? future : undefined },
      now,
    );
    expect(error).not.toBeNull();
  });
});
