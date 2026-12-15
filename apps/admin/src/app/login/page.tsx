import Link from "next/link";
import { Icon } from "@/components/icons";
import { oidcConfigured } from "@/lib/auth/session";
import { isDevBypassEnabled } from "@/lib/auth/gate";

const REASONS: Record<string, string> = {
  unauthenticated: "Sign in to continue.",
  expired: "Your admin session expired. Sign in again.",
  not_admin: "This account does not have the admin role. Access denied.",
  mfa_required: "Multi-factor authentication is required for admin access. Sign in again and complete MFA at your identity provider.",
  missing_capability: "Your admin role does not include this capability.",
};
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const { reason } = await searchParams;
  const configured = oidcConfigured();
  const devBypass = isDevBypassEnabled();
  return (
    <div className="login-wrap"><div className="card login-card">
      <div className="brand"><span className="brand-mark"><Icon name="shield" size={20} /></span>Medora Admin</div>
      <div>
        <h1 style={{ fontSize: 24, lineHeight: "32px" }}>Administrator sign-in</h1>
        <p className="muted small" style={{ marginTop: 8 }}>
          Professional verification, model releases and audit controls. This console holds
          minimal metadata only — no patient records.
        </p>
      </div>
      {reason && REASONS[reason] ? <div className="banner banner-warning" role="alert">
        <Icon name="warning" size={18} /><span>{REASONS[reason]}</span></div> : null}
      <div className="banner"><Icon name="lock" size={18} /><span>
        <strong>MFA required.</strong> Admin accounts must complete multi-factor authentication
        at the identity provider; sessions without MFA are rejected.</span></div>
      {configured ? (
        <a className="btn btn-primary" href="/api/auth/login">Sign in with your identity provider</a>
      ) : (
        <div className="banner banner-danger" role="alert"><Icon name="warning" size={18} /><span>
          OIDC is not configured. Set <span className="mono">OIDC_ISSUER</span>,{" "}
          <span className="mono">OIDC_CLIENT_ID</span> and <span className="mono">OIDC_REDIRECT_URI</span>.
        </span></div>
      )}
      {devBypass ? <div className="banner banner-warning"><Icon name="warning" size={18} /><span>
        <strong>Dev bypass is ON</strong> (<span className="mono">MEDORA_ADMIN_DEV_BYPASS=true</span>).
        You are signed in as a synthetic local admin. This flag is ignored in production.
        <div style={{ marginTop: 12 }}><Link className="btn btn-sm" href="/">Open console (synthetic)</Link></div>
      </span></div> : null}
    </div></div>
  );
}
