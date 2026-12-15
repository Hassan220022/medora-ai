import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AdminSession } from "./gate";

/** OIDC authorization-code + PKCE. Provider-agnostic; discovery via issuer. */
export interface OidcConfig { issuer: string; clientId: string; clientSecret?: string; redirectUri: string }
export function oidcConfig(): OidcConfig {
  const issuer = process.env.OIDC_ISSUER, clientId = process.env.OIDC_CLIENT_ID,
    redirectUri = process.env.OIDC_REDIRECT_URI;
  if (!issuer || !clientId || !redirectUri) throw new Error("OIDC is not configured.");
  return { issuer: issuer.replace(/\/$/, ""), clientId, clientSecret: process.env.OIDC_CLIENT_SECRET, redirectUri };
}
interface Discovery { authorization_endpoint: string; token_endpoint: string; jwks_uri: string; issuer: string }
let discoveryCache: { at: number; doc: Discovery } | null = null;
export async function discover(cfg: OidcConfig): Promise<Discovery> {
  if (discoveryCache && Date.now() - discoveryCache.at < 3_600_000) return discoveryCache.doc;
  const res = await fetch(`${cfg.issuer}/.well-known/openid-configuration`, { cache: "no-store" });
  if (!res.ok) throw new Error(`OIDC discovery failed (${res.status}).`);
  const doc = (await res.json()) as Discovery;
  if (doc.issuer.replace(/\/$/, "") !== cfg.issuer) throw new Error("OIDC issuer mismatch.");
  discoveryCache = { at: Date.now(), doc };
  return doc;
}
export const pkcePair = () => {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
};
export const randomToken = () => randomBytes(32).toString("base64url");

function extractRoles(claims: Record<string, unknown>): string[] {
  const roles = new Set<string>();
  for (const key of ["roles", "groups"]) {
    const v = claims[key];
    if (Array.isArray(v)) v.forEach(r => typeof r === "string" && roles.add(r));
  }
  const realm = claims["realm_access"] as { roles?: unknown } | undefined;
  if (Array.isArray(realm?.roles)) realm.roles.forEach(r => typeof r === "string" && roles.add(r));
  if (typeof claims["role"] === "string") roles.add(claims["role"]);
  return [...roles];
}
function hasMfa(claims: Record<string, unknown>): boolean {
  const amr = claims["amr"];
  if (Array.isArray(amr) && amr.some(m => ["mfa", "otp", "totp", "hwk", "swk", "webauthn"].includes(String(m)))) return true;
  const acr = typeof claims["acr"] === "string" ? claims["acr"] : "";
  const required = (process.env.OIDC_MFA_ACR_VALUES ?? "").split(",").map(s => s.trim()).filter(Boolean);
  if (required.length) return required.includes(acr);
  return /mfa|aal2|loa2|2fa/i.test(acr);
}
export async function exchangeCode(cfg: OidcConfig, code: string, verifier: string, nonce: string): Promise<AdminSession> {
  const doc = await discover(cfg);
  const body = new URLSearchParams({
    grant_type: "authorization_code", code, redirect_uri: cfg.redirectUri,
    client_id: cfg.clientId, code_verifier: verifier,
    ...(cfg.clientSecret ? { client_secret: cfg.clientSecret } : {}),
  });
  const res = await fetch(doc.token_endpoint, {
    method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body,
  });
  if (!res.ok) throw new Error(`Token exchange failed (${res.status}).`);
  const tokens = (await res.json()) as { id_token?: string; access_token?: string; expires_in?: number };
  if (!tokens.id_token) throw new Error("Identity provider returned no id_token.");
  const { payload } = await jwtVerify(tokens.id_token, createRemoteJWKSet(new URL(doc.jwks_uri)), {
    issuer: doc.issuer, audience: cfg.clientId,
  });
  if (payload.nonce !== nonce) throw new Error("OIDC nonce mismatch.");
  const claims = payload as Record<string, unknown>;
  return {
    subjectId: String(payload.sub), email: typeof claims["email"] === "string" ? claims["email"] : undefined,
    name: typeof claims["name"] === "string" ? claims["name"] : undefined,
    roles: extractRoles(claims), mfa: hasMfa(claims),
    expiresAt: Math.floor(Date.now() / 1000) + Math.min(tokens.expires_in ?? 8 * 3600, 8 * 3600),
    accessToken: tokens.access_token,
  };
}
