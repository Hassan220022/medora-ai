import { NextResponse } from "next/server";
import { discover, oidcConfig, pkcePair, randomToken } from "@/lib/auth/oidc";
export async function GET() {
  let cfg; try { cfg = oidcConfig(); } catch { return NextResponse.redirect(new URL("/login?reason=unauthenticated", process.env.OIDC_REDIRECT_URI ?? "http://localhost:3100")); }
  const doc = await discover(cfg);
  const { verifier, challenge } = pkcePair();
  const state = randomToken(), nonce = randomToken();
  const url = new URL(doc.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  url.searchParams.set("scope", "openid profile email");
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  const acr = process.env.OIDC_MFA_ACR_VALUES;
  if (acr) url.searchParams.set("acr_values", acr);
  const res = NextResponse.redirect(url);
  const opts = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/api/auth", maxAge: 600 };
  res.cookies.set("medora_oidc_verifier", verifier, opts);
  res.cookies.set("medora_oidc_state", state, opts);
  res.cookies.set("medora_oidc_nonce", nonce, opts);
  return res;
}
