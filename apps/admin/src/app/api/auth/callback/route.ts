import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { exchangeCode, oidcConfig } from "@/lib/auth/oidc";
import { evaluateAccess } from "@/lib/auth/gate";
import { setSessionCookie } from "@/lib/auth/session";
export async function GET(req: NextRequest) {
  const origin = new URL(process.env.OIDC_REDIRECT_URI ?? req.url).origin;
  const fail = (reason: string) => NextResponse.redirect(new URL(`/login?reason=${reason}`, origin));
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const jar = await cookies();
  const verifier = jar.get("medora_oidc_verifier")?.value;
  const expectedState = jar.get("medora_oidc_state")?.value;
  const nonce = jar.get("medora_oidc_nonce")?.value;
  if (!code || !state || !verifier || !nonce || state !== expectedState) return fail("unauthenticated");
  try {
    const session = await exchangeCode(oidcConfig(), code, verifier, nonce);
    const decision = evaluateAccess(session, { adminRole: process.env.OIDC_ADMIN_ROLE });
    if (!decision.allowed) return fail(decision.reason);
    await setSessionCookie(session);
    const res = NextResponse.redirect(new URL("/", origin));
    for (const n of ["medora_oidc_verifier", "medora_oidc_state", "medora_oidc_nonce"]) res.cookies.delete(n);
    return res;
  } catch { return fail("unauthenticated"); }
}
