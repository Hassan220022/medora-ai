import { can, type Capability } from "@medora/medical-policy";

export interface AdminSession {
  subjectId: string; email?: string; name?: string;
  roles: string[]; mfa: boolean; expiresAt: number; // epoch seconds
  devBypass?: boolean; accessToken?: string;
}
export type AccessDecision =
  | { allowed: true }
  | { allowed: false; reason: "unauthenticated" | "expired" | "not_admin" | "mfa_required" | "missing_capability" };

export function evaluateAccess(
  session: AdminSession | null,
  opts: { adminRole?: string; capability?: Capability; nowSeconds?: number; requireMfa?: boolean } = {},
): AccessDecision {
  if (!session) return { allowed: false, reason: "unauthenticated" };
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (session.expiresAt <= now) return { allowed: false, reason: "expired" };
  const adminRole = opts.adminRole ?? "admin";
  if (!session.roles.includes(adminRole))
    return { allowed: false, reason: "not_admin" };
  if ((opts.requireMfa ?? true) && !session.mfa && !session.devBypass)
    return { allowed: false, reason: "mfa_required" };
  if (opts.capability && !can("admin", opts.capability))
    return { allowed: false, reason: "missing_capability" };
  return { allowed: true };
}
export function isDevBypassEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV !== "production" && env.MEDORA_ADMIN_DEV_BYPASS === "true";
}
export function isDemoDataEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NODE_ENV !== "production" &&
    (env.MEDORA_ADMIN_DEMO_DATA === "true" || env.MEDORA_ADMIN_DEV_BYPASS === "true" || !env.MEDORA_API_BASE_URL);
}
