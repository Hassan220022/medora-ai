import type { ModelRelease } from "./types";

/**
 * Pure model-release rules, shared by the detail page (to disable forms with
 * an explanation) and the Server Actions (to re-validate server-side before
 * calling the API). The backend remains the authority; these checks exist so
 * an invalid or unsafe transition is refused early with a clear reason.
 */

export type ModelReleaseStatus = ModelRelease["status"];

/** The slice of a release these rules need. */
export type ReleaseRef = Pick<ModelRelease, "status" | "revision">;

export type ValidationResult = { ok: true } | { ok: false; error: string };

const OK: ValidationResult = { ok: true };
const fail = (error: string): ValidationResult => ({ ok: false, error });

/** Revoked and superseded releases are terminal: no rollout, no re-revoke. */
export function canRollout(release: Pick<ModelRelease, "status">): boolean {
  return release.status !== "revoked" && release.status !== "superseded";
}

export function canRevoke(release: Pick<ModelRelease, "status">): boolean {
  return release.status !== "revoked" && release.status !== "superseded";
}

/** Human explanation for a blocked rollout, or null when rollout is allowed. */
export function rolloutBlockedReason(release: Pick<ModelRelease, "status">): string | null {
  if (release.status === "revoked")
    return "This release has been revoked. A revoked release can never be rolled out again; publish a new revision instead.";
  if (release.status === "superseded")
    return "This release has been superseded by a newer revision and can no longer be rolled out.";
  return null;
}

/** Human explanation for a blocked revocation, or null when revocation is allowed. */
export function revokeBlockedReason(release: Pick<ModelRelease, "status">): string | null {
  if (release.status === "revoked") return "This release is already revoked.";
  if (release.status === "superseded")
    return "This release has been superseded by a newer revision and cannot be revoked from here.";
  return null;
}

/**
 * Stage label for a rollout percentage:
 * 0 = not rolled out, 1–24 = early staged, 25–99 = staged, 100 = fully released.
 * Out-of-range values are clamped to the nearest stage (the API schema already
 * bounds rolloutPercent to 0–100; this only guards display).
 */
export function rolloutStage(rolloutPercent: number): string {
  if (!Number.isFinite(rolloutPercent) || rolloutPercent <= 0) return "Not rolled out";
  if (rolloutPercent < 25) return "Early staged rollout";
  if (rolloutPercent < 100) return "Staged rollout";
  return "Fully released";
}

function validateReason(reason: string): ValidationResult {
  const trimmed = reason.trim();
  if (trimmed.length < 3) return fail("A reason of at least 3 characters is required.");
  if (trimmed.length > 1000) return fail("The reason must be at most 1000 characters.");
  return OK;
}

export function validateRollout(
  release: ReleaseRef,
  input: { rolloutPercent: number; reason: string },
): ValidationResult {
  const blocked = rolloutBlockedReason(release);
  if (blocked) return fail(blocked);
  if (!Number.isInteger(input.rolloutPercent) || input.rolloutPercent < 0 || input.rolloutPercent > 100)
    return fail("Rollout percent must be a whole number between 0 and 100.");
  return validateReason(input.reason);
}

export function validateRevoke(
  release: ReleaseRef,
  input: { reason: string; confirmRevision: string },
): ValidationResult {
  const blocked = revokeBlockedReason(release);
  if (blocked) return fail(blocked);
  const reason = validateReason(input.reason);
  if (!reason.ok) return reason;
  // Exact match, no trimming or case-folding: typing the revision is the
  // deliberate confirmation that this specific release is being revoked.
  if (input.confirmRevision !== release.revision)
    return fail("Confirmation does not match the release revision. Type the revision exactly to revoke.");
  return OK;
}
