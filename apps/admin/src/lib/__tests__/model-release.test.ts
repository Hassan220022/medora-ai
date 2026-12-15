import { describe, expect, it } from "vitest";
import {
  canRevoke,
  canRollout,
  revokeBlockedReason,
  rolloutBlockedReason,
  rolloutStage,
  validateRevoke,
  validateRollout,
  type ModelReleaseStatus,
  type ReleaseRef,
} from "../model-release";

const release = (status: ModelReleaseStatus, revision = "rev-2026-12-01"): ReleaseRef => ({
  status,
  revision,
});

describe("canRollout / canRevoke", () => {
  it.each(["draft", "staged", "released"] as const)("allows rollout and revoke for %s", (status) => {
    expect(canRollout(release(status))).toBe(true);
    expect(canRevoke(release(status))).toBe(true);
    expect(rolloutBlockedReason(release(status))).toBeNull();
    expect(revokeBlockedReason(release(status))).toBeNull();
  });

  it.each(["revoked", "superseded"] as const)("blocks rollout and re-revoke for %s", (status) => {
    expect(canRollout(release(status))).toBe(false);
    expect(canRevoke(release(status))).toBe(false);
    expect(rolloutBlockedReason(release(status))).toMatch(/revoked|superseded/);
    expect(revokeBlockedReason(release(status))).toMatch(/revoked|superseded/);
  });
});

describe("rolloutStage", () => {
  it.each([
    [0, "Not rolled out"],
    [1, "Early staged rollout"],
    [10, "Early staged rollout"],
    [24, "Early staged rollout"],
    [25, "Staged rollout"],
    [50, "Staged rollout"],
    [99, "Staged rollout"],
    [100, "Fully released"],
  ] as const)("labels %i%% as %s", (percent, label) => {
    expect(rolloutStage(percent)).toBe(label);
  });

  it("clamps out-of-range values for display", () => {
    expect(rolloutStage(-5)).toBe("Not rolled out");
    expect(rolloutStage(150)).toBe("Fully released");
    expect(rolloutStage(Number.NaN)).toBe("Not rolled out");
  });
});

describe("validateRollout", () => {
  const valid = { rolloutPercent: 25, reason: "Expand staged rollout after pilot checks" };

  it("accepts a valid rollout on draft, staged and released releases", () => {
    for (const status of ["draft", "staged", "released"] as const)
      expect(validateRollout(release(status), valid)).toEqual({ ok: true });
  });

  it("accepts the 0 and 100 boundaries", () => {
    expect(validateRollout(release("staged"), { ...valid, rolloutPercent: 0 }).ok).toBe(true);
    expect(validateRollout(release("staged"), { ...valid, rolloutPercent: 100 }).ok).toBe(true);
  });

  it.each(["revoked", "superseded"] as const)("refuses rollout of a %s release", (status) => {
    const result = validateRollout(release(status), valid);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/revoked|superseded/);
  });

  it.each([-1, 101, 12.5, Number.NaN])("refuses rollout percent %s", (rolloutPercent) => {
    expect(validateRollout(release("staged"), { ...valid, rolloutPercent }).ok).toBe(false);
  });

  it.each(["", "  ", "ab", "x".repeat(1001)])("refuses an inadequate reason (%j)", (reason) => {
    expect(validateRollout(release("staged"), { ...valid, reason }).ok).toBe(false);
  });
});

describe("validateRevoke", () => {
  const valid = { reason: "Safety defect found in this revision", confirmRevision: "rev-2026-12-01" };

  it("accepts revocation with reason and exact revision confirmation", () => {
    for (const status of ["draft", "staged", "released"] as const)
      expect(validateRevoke(release(status), valid)).toEqual({ ok: true });
  });

  it.each(["revoked", "superseded"] as const)("refuses to revoke a %s release again", (status) => {
    expect(validateRevoke(release(status), valid).ok).toBe(false);
  });

  it.each(["", "  ", "no", "x".repeat(1001)])("refuses an inadequate reason (%j)", (reason) => {
    expect(validateRevoke(release("released"), { ...valid, reason }).ok).toBe(false);
  });

  it.each([
    "rev-2026-12-02", // different revision
    "REV-2026-12-01", // case differs
    " rev-2026-12-01", // leading space — exact match required
    "rev-2026-12-01 ", // trailing space
    "",
  ])("refuses confirmation %j that is not exactly the revision", (confirmRevision) => {
    const result = validateRevoke(release("released"), { ...valid, confirmRevision });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/exactly/);
  });
});
