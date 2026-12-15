import { describe, expect, it } from "vitest";
import {
  evaluateAccess,
  isDemoDataEnabled,
  isDevBypassEnabled,
  type AdminSession,
} from "../auth/gate";

const NOW = 1_700_000_000; // fixed epoch seconds for deterministic expiry checks

function session(overrides: Partial<AdminSession> = {}): AdminSession {
  return {
    subjectId: "admin-1",
    email: "admin@example.invalid",
    name: "Synthetic Admin",
    roles: ["admin"],
    mfa: true,
    expiresAt: NOW + 3600,
    ...overrides,
  };
}

describe("evaluateAccess", () => {
  it("allows an MFA-verified admin with a live session", () => {
    expect(evaluateAccess(session(), { nowSeconds: NOW })).toEqual({ allowed: true });
  });

  it("rejects an unauthenticated (null) session", () => {
    expect(evaluateAccess(null, { nowSeconds: NOW })).toEqual({
      allowed: false,
      reason: "unauthenticated",
    });
  });

  it("rejects an expired session", () => {
    expect(evaluateAccess(session({ expiresAt: NOW - 1 }), { nowSeconds: NOW })).toEqual({
      allowed: false,
      reason: "expired",
    });
  });

  it("treats a session expiring exactly now as expired", () => {
    expect(evaluateAccess(session({ expiresAt: NOW }), { nowSeconds: NOW })).toEqual({
      allowed: false,
      reason: "expired",
    });
  });

  it("rejects a signed-in user without the admin role", () => {
    expect(evaluateAccess(session({ roles: ["clinician"] }), { nowSeconds: NOW })).toEqual({
      allowed: false,
      reason: "not_admin",
    });
    expect(evaluateAccess(session({ roles: [] }), { nowSeconds: NOW })).toEqual({
      allowed: false,
      reason: "not_admin",
    });
  });

  it("requires MFA for admins by default", () => {
    expect(evaluateAccess(session({ mfa: false }), { nowSeconds: NOW })).toEqual({
      allowed: false,
      reason: "mfa_required",
    });
  });

  it("skips the MFA requirement only for an explicit dev-bypass session", () => {
    expect(
      evaluateAccess(session({ mfa: false, devBypass: true }), { nowSeconds: NOW }),
    ).toEqual({ allowed: true });
  });

  it("honors requireMfa: false when a caller explicitly opts out", () => {
    expect(
      evaluateAccess(session({ mfa: false }), { nowSeconds: NOW, requireMfa: false }),
    ).toEqual({ allowed: true });
  });

  it("allows capabilities the admin role holds (per @medora/medical-policy)", () => {
    for (const capability of ["admin_verification", "model_release", "audit"] as const) {
      expect(evaluateAccess(session(), { nowSeconds: NOW, capability })).toEqual({
        allowed: true,
      });
    }
  });

  it("denies capabilities the admin role does not hold", () => {
    expect(
      evaluateAccess(session(), { nowSeconds: NOW, capability: "patient_chat" }),
    ).toEqual({ allowed: false, reason: "missing_capability" });
    expect(
      evaluateAccess(session(), { nowSeconds: NOW, capability: "clinician_workspace" }),
    ).toEqual({ allowed: false, reason: "missing_capability" });
  });

  it("accepts a custom admin role name", () => {
    expect(
      evaluateAccess(session({ roles: ["medora-admins"] }), {
        nowSeconds: NOW,
        adminRole: "medora-admins",
      }),
    ).toEqual({ allowed: true });
  });

  it("rejects other roles when a custom admin role is configured", () => {
    expect(
      evaluateAccess(session({ roles: ["clinician", "support"] }), {
        nowSeconds: NOW,
        adminRole: "medora-admins",
      }),
    ).toEqual({ allowed: false, reason: "not_admin" });
  });

  it("a custom admin role replaces the literal 'admin' role (no widening)", () => {
    expect(
      evaluateAccess(session({ roles: ["admin"] }), {
        nowSeconds: NOW,
        adminRole: "medora-admins",
      }),
    ).toEqual({ allowed: false, reason: "not_admin" });
  });

  it("checks expiry before role and MFA", () => {
    expect(
      evaluateAccess(session({ expiresAt: NOW - 5, roles: [], mfa: false }), {
        nowSeconds: NOW,
      }),
    ).toEqual({ allowed: false, reason: "expired" });
  });
});

describe("isDevBypassEnabled", () => {
  it("is true only outside production with the flag set to 'true'", () => {
    expect(
      isDevBypassEnabled({ NODE_ENV: "development", MEDORA_ADMIN_DEV_BYPASS: "true" }),
    ).toBe(true);
    expect(isDevBypassEnabled({ NODE_ENV: "test", MEDORA_ADMIN_DEV_BYPASS: "true" })).toBe(
      true,
    );
  });

  it("is always false in production, even with the flag set", () => {
    expect(
      isDevBypassEnabled({ NODE_ENV: "production", MEDORA_ADMIN_DEV_BYPASS: "true" }),
    ).toBe(false);
  });

  it("is false when the flag is unset or not exactly 'true'", () => {
    expect(isDevBypassEnabled({ NODE_ENV: "development" })).toBe(false);
    expect(
      isDevBypassEnabled({ NODE_ENV: "development", MEDORA_ADMIN_DEV_BYPASS: "false" }),
    ).toBe(false);
    expect(
      isDevBypassEnabled({ NODE_ENV: "development", MEDORA_ADMIN_DEV_BYPASS: "1" }),
    ).toBe(false);
    expect(isDevBypassEnabled({})).toBe(false);
  });
});

describe("isDemoDataEnabled", () => {
  it("is always false in production", () => {
    expect(
      isDemoDataEnabled({
        NODE_ENV: "production",
        MEDORA_ADMIN_DEMO_DATA: "true",
        MEDORA_ADMIN_DEV_BYPASS: "true",
      }),
    ).toBe(false);
    expect(isDemoDataEnabled({ NODE_ENV: "production" })).toBe(false);
  });

  it("is true in development when the demo flag is set", () => {
    expect(
      isDemoDataEnabled({
        NODE_ENV: "development",
        MEDORA_ADMIN_DEMO_DATA: "true",
        MEDORA_API_BASE_URL: "http://localhost:8000",
      }),
    ).toBe(true);
  });

  it("is true in development when dev bypass is set", () => {
    expect(
      isDemoDataEnabled({
        NODE_ENV: "development",
        MEDORA_ADMIN_DEV_BYPASS: "true",
        MEDORA_API_BASE_URL: "http://localhost:8000",
      }),
    ).toBe(true);
  });

  it("is true in development when no backend API URL is configured", () => {
    expect(isDemoDataEnabled({ NODE_ENV: "development" })).toBe(true);
  });

  it("is false in development with a backend configured and no demo flags", () => {
    expect(
      isDemoDataEnabled({
        NODE_ENV: "development",
        MEDORA_API_BASE_URL: "http://localhost:8000",
      }),
    ).toBe(false);
    expect(
      isDemoDataEnabled({
        NODE_ENV: "development",
        MEDORA_ADMIN_DEMO_DATA: "false",
        MEDORA_ADMIN_DEV_BYPASS: "false",
        MEDORA_API_BASE_URL: "http://localhost:8000",
      }),
    ).toBe(false);
  });
});
