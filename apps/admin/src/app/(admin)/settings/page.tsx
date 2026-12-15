import type { Metadata } from "next";
import { Fragment } from "react";
import { POLICY_VERSION } from "@medora/medical-policy";
import { Badge, Card, DefinitionList, PageHeader } from "@/components/ui";
import { isDemoDataEnabled, isDevBypassEnabled } from "@/lib/auth/gate";
import { oidcConfigured, requireAdmin } from "@/lib/auth/session";
import { fmtDate } from "@/lib/format";

export const metadata: Metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

/** Host only — never render full URLs that might carry credentials, and never secrets. */
function hostOnly(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).host;
  } catch {
    return "configured (unparseable URL)";
  }
}

function onOff(value: boolean) {
  return value ? <Badge tone="warning">enabled</Badge> : <Badge tone="success">disabled</Badge>;
}

/**
 * Read-only configuration status. Shows whether things are configured and,
 * at most, a host name — never tokens, client secrets, or session secrets.
 */
export default async function SettingsPage() {
  const session = await requireAdmin();

  const nodeEnv = process.env.NODE_ENV ?? "development";
  const isProduction = nodeEnv === "production";
  const apiHost = hostOnly(process.env.MEDORA_API_BASE_URL);
  const issuerHost = hostOnly(process.env.OIDC_ISSUER);
  const oidcReady = oidcConfigured();
  const adminRole = process.env.OIDC_ADMIN_ROLE ?? "admin";
  const mfaAcrConfigured = Boolean(process.env.OIDC_MFA_ACR_VALUES?.trim());
  const devBypass = isDevBypassEnabled();
  const demoData = isDemoDataEnabled();
  const sessionSecretConfigured = (process.env.ADMIN_SESSION_SECRET?.length ?? 0) >= 32;

  return (
    <>
      <PageHeader
        title="Settings"
        description="Read-only configuration status for this admin console. Secrets and tokens are never displayed."
      />

      {isProduction && (process.env.MEDORA_ADMIN_DEV_BYPASS === "true" ||
        process.env.MEDORA_ADMIN_DEMO_DATA === "true") ? (
        <div className="banner banner-danger" role="alert">
          <span>
            <strong>Production warning:</strong> dev bypass / demo data environment flags are set
            in a production environment. They are ignored when NODE_ENV=production, but they must
            be removed from the deployed configuration.
          </span>
        </div>
      ) : null}

      <div className="grid-2">
        <Card title="Environment">
          <DefinitionList
            items={[
              ["Environment (NODE_ENV)", <Badge key="env" tone={isProduction ? "accent" : "warning"}>{nodeEnv}</Badge>],
              [
                "Backend API base URL",
                apiHost ? (
                  <Fragment key="api">
                    Configured · <span className="mono">{apiHost}</span>
                  </Fragment>
                ) : (
                  <Badge key="api" tone="warning">not configured</Badge>
                ),
              ],
              ["Medical policy version", POLICY_VERSION],
              [
                "Session secret (ADMIN_SESSION_SECRET)",
                sessionSecretConfigured ? (
                  <Badge key="secret" tone="success">configured (32+ chars)</Badge>
                ) : (
                  <Badge key="secret" tone="danger">missing or too short</Badge>
                ),
              ],
            ]}
          />
        </Card>

        <Card title="Authentication (OIDC)">
          <DefinitionList
            items={[
              [
                "OIDC configured",
                oidcReady ? <Badge key="oidc" tone="success">yes</Badge> : <Badge key="oidc" tone="warning">no</Badge>,
              ],
              [
                "Issuer host",
                issuerHost ? <span key="issuer" className="mono">{issuerHost}</span> : "—",
              ],
              ["Admin role name", <span key="role" className="mono">{adminRole}</span>],
              [
                "MFA ACR values configured",
                mfaAcrConfigured ? "yes" : "no (amr/acr heuristics apply)",
              ],
            ]}
          />
          <p className="small muted" style={{ marginTop: "var(--s-4)" }}>
            MFA is required for every admin session: sign-in is rejected unless the identity
            provider asserts a second factor (amr/acr claims), and the admin role above must be
            present in the roles, groups, or realm_access claims. Enforce MFA for admins at the
            identity provider as well.
          </p>
        </Card>

        <Card title="Development flags">
          <DefinitionList
            items={[
              ["Dev bypass (MEDORA_ADMIN_DEV_BYPASS)", onOff(devBypass)],
              ["Synthetic demo data (MEDORA_ADMIN_DEMO_DATA)", onOff(demoData)],
            ]}
          />
          <p className="small muted" style={{ marginTop: "var(--s-4)" }}>
            Both flags are local-development only and are always ignored when
            NODE_ENV=production. Demo data is synthetic and banner-labeled wherever it appears;
            it must never be enabled in a deployed environment.
          </p>
        </Card>

        <Card title="Your session">
          <DefinitionList
            items={[
              ["Subject", <span key="sub" className="mono">{session.subjectId}</span>],
              ["Name", session.name ?? "—"],
              ["Email", session.email ?? "—"],
              [
                "Roles",
                session.roles.length > 0 ? session.roles.join(", ") : "—",
              ],
              [
                "MFA verified",
                session.mfa ? <Badge key="mfa" tone="success">yes</Badge> : <Badge key="mfa" tone="danger">no</Badge>,
              ],
              ["Dev bypass session", onOff(Boolean(session.devBypass))],
              ["Expires", fmtDate(new Date(session.expiresAt * 1000).toISOString())],
            ]}
          />
        </Card>
      </div>

      <Card title="Security notes">
        <ul className="stack small" style={{ margin: 0, paddingLeft: "var(--s-5)" }}>
          <li>No PHI: this console handles minimal operational metadata only — never patient records, health data, or document contents.</li>
          <li>The admin access token stays server-side, encrypted inside an httpOnly session cookie; it is never sent to the browser.</li>
          <li>Every administrative mutation requires a reason and is recorded in the audit log.</li>
          <li>Authorization is enforced server-side on every page and action, not by hiding navigation.</li>
          <li>Synthetic demo data is development-only, clearly banner-labeled, and disabled in production.</li>
          <li>Keep ADMIN_SESSION_SECRET and OIDC_CLIENT_SECRET in the deployment secret store; rotate them if exposed.</li>
        </ul>
      </Card>
    </>
  );
}
