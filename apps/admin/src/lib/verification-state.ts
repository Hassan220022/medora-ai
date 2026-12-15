import type { DecisionInput, VerificationStatus } from "./types";

/**
 * Pure state machine for professional verification decisions.
 *
 * Allowed transitions:
 *   pending       -> approve (verified) | reject (rejected)
 *   verified      -> expire (expired)   | revoke (revoked)
 *   expired       -> approve (verified, re-verification) | revoke (revoked)
 *   rejected      -> (none) A rejected clinician must re-submit; re-submission
 *                    creates a new `pending` request. Approving a rejected
 *                    request in place would erase the rejection from the
 *                    audit trail, so no in-place action is offered.
 *   revoked       -> (none) Revocation is terminal in admin. Any return to
 *                    practice requires a fresh submission and review outside
 *                    this console's decision actions.
 *   not_submitted -> (none) Nothing has been submitted to decide on.
 *
 * This module is the single source of truth for the admin UI and Server
 * Actions. The backend must enforce the same transitions independently;
 * client/admin-side checks are never authorization.
 */
export type DecisionAction = DecisionInput["action"];

const TRANSITIONS: Readonly<Record<VerificationStatus, readonly DecisionAction[]>> = {
  not_submitted: [],
  pending: ["approve", "reject"],
  verified: ["expire", "revoke"],
  rejected: [],
  expired: ["approve", "revoke"],
  revoked: [],
};

const RESULTING_STATUS: Readonly<Record<DecisionAction, VerificationStatus>> = {
  approve: "verified",
  reject: "rejected",
  expire: "expired",
  revoke: "revoked",
};

/** Actions an admin may take from `status`, in display order. */
export function allowedActions(status: VerificationStatus): readonly DecisionAction[] {
  return TRANSITIONS[status];
}

export function canTransition(status: VerificationStatus, action: DecisionAction): boolean {
  return TRANSITIONS[status].includes(action);
}

export function resultingStatus(action: DecisionAction): VerificationStatus {
  return RESULTING_STATUS[action];
}

/** Human explanation for statuses with no available decision, else null. */
export function noActionExplanation(status: VerificationStatus): string | null {
  switch (status) {
    case "rejected":
      return "This request was rejected and cannot be approved in place. The clinician must re-submit, which creates a new pending request for review.";
    case "revoked":
      return "Verification was revoked. Revocation is terminal in the admin console; no further decision can be taken on this request.";
    case "not_submitted":
      return "Nothing has been submitted yet, so there is no decision to take.";
    default:
      return null;
  }
}

/**
 * Validate a decision against the request's current status.
 * Returns an error message, or null when the decision may proceed.
 * Rules: transition must be allowed; reason is always required
 * (at least 3 non-whitespace characters, mirroring DecisionInputSchema);
 * approve requires a valid, future expiresAt; expiresAt must not be
 * supplied for other actions (it would silently do nothing).
 * `now` is injectable for tests.
 */
export function validateDecision(
  status: VerificationStatus,
  input: DecisionInput,
  now: Date = new Date(),
): string | null {
  if (!canTransition(status, input.action)) {
    const allowed = allowedActions(status);
    return allowed.length === 0
      ? `No decision can be taken on a request with status "${status}".`
      : `Cannot ${input.action} a request with status "${status}". Allowed actions: ${allowed.join(", ")}.`;
  }
  if (!input.reason || input.reason.trim().length < 3) {
    return "A reason of at least 3 characters is required for every decision.";
  }
  if (input.action === "approve") {
    if (!input.expiresAt || input.expiresAt.trim() === "") {
      return "An expiry date is required when approving verification.";
    }
    const expiry = new Date(input.expiresAt);
    if (Number.isNaN(expiry.getTime())) {
      return "The expiry date is not a valid date.";
    }
    if (expiry.getTime() <= now.getTime()) {
      return "The expiry date must be in the future.";
    }
  } else if (input.expiresAt && input.expiresAt.trim() !== "") {
    return "An expiry date only applies when approving verification.";
  }
  return null;
}
