import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual, createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Capability } from "@medora/medical-policy";
import { evaluateAccess, isDevBypassEnabled, type AdminSession } from "./gate";

export const SESSION_COOKIE = "medora_admin_session";
const MAX_AGE = 60 * 60 * 8; // 8h admin session

function secret(): string {
  const s = process.env.ADMIN_SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("ADMIN_SESSION_SECRET must be set to 32+ characters.");
  return s;
}
const b64u = (b: Buffer) => b.toString("base64url");
function sign(payload: string): string {
  return b64u(createHmac("sha256", secret()).update(payload).digest());
}
/** Session cookie: HMAC-signed; access token AES-256-GCM encrypted inside. */
export function encodeSession(session: AdminSession): string {
  const { accessToken, ...rest } = session;
  let enc: string | undefined;
  if (accessToken) {
    const key = createHash("sha256").update(secret()).digest();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const ct = Buffer.concat([cipher.update(accessToken, "utf8"), cipher.final()]);
    enc = [b64u(iv), b64u(cipher.getAuthTag()), b64u(ct)].join(".");
  }
  const payload = b64u(Buffer.from(JSON.stringify({ ...rest, enc })));
  return `${payload}.${sign(payload)}`;
}
export function decodeSession(value: string | undefined): AdminSession | null {
  if (!value) return null;
  const [payload, sig] = value.split(".");
  if (!payload || !sig) return null;
  try {
    const expected = Buffer.from(sign(payload));
    const actual = Buffer.from(sig);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as AdminSession & { enc?: string };
    let accessToken: string | undefined;
    if (data.enc) {
      const [iv, tag, ct] = data.enc.split(".").map(s => Buffer.from(s!, "base64url"));
      const key = createHash("sha256").update(secret()).digest();
      const decipher = createDecipheriv("aes-256-gcm", key, iv!);
      decipher.setAuthTag(tag!);
      accessToken = Buffer.concat([decipher.update(ct!), decipher.final()]).toString("utf8");
    }
    const { enc: _enc, ...rest } = data;
    return { ...rest, accessToken };
  } catch { return null; }
}
export async function setSessionCookie(session: AdminSession): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, encodeSession(session), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production",
    path: "/", maxAge: MAX_AGE,
  });
}
export async function clearSessionCookie(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}
export async function getSession(): Promise<AdminSession | null> {
  if (isDevBypassEnabled()) {
    return { subjectId: "dev-admin-synthetic", name: "Dev Admin (synthetic bypass)",
      email: "dev-admin@example.invalid", roles: ["admin"], mfa: true,
      expiresAt: Math.floor(Date.now() / 1000) + MAX_AGE, devBypass: true };
  }
  return decodeSession((await cookies()).get(SESSION_COOKIE)?.value);
}
/** Gate for pages: redirects to /login with a reason when not an MFA admin. */
export async function requireAdmin(capability?: Capability): Promise<AdminSession> {
  const session = await getSession();
  const decision = evaluateAccess(session, { adminRole: process.env.OIDC_ADMIN_ROLE, capability });
  if (!decision.allowed) redirect(`/login?reason=${decision.reason}`);
  return session!;
}
/** Gate for Server Actions / Route Handlers: throws instead of redirecting. */
export async function requireAdminAction(capability?: Capability): Promise<AdminSession> {
  const session = await getSession();
  const decision = evaluateAccess(session, { adminRole: process.env.OIDC_ADMIN_ROLE, capability });
  if (!decision.allowed) throw new Error(`Forbidden: ${decision.reason}`);
  return session!;
}
export function oidcConfigured(): boolean {
  return Boolean(process.env.OIDC_ISSUER && process.env.OIDC_CLIENT_ID && process.env.OIDC_REDIRECT_URI);
}
