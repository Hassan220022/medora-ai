import {
  Card,
  DefinitionList,
  EmptyState,
  ErrorState,
  PageHeader,
  StatusBadge,
  SyntheticBanner,
} from "@/components/ui";
import { adminApi, ApiError } from "@/lib/api/client";
import { requireAdmin } from "@/lib/auth/session";
import { fmtDate } from "@/lib/format";
import type { Organization, Sourced } from "@/lib/types";

export default async function OrganizationsPage() {
  const session = await requireAdmin();

  let result: Sourced<Organization[]> | null = null;
  let loadError: string | null = null;
  try {
    result = await adminApi.listOrganizations(session.accessToken);
  } catch (e) {
    loadError =
      e instanceof ApiError ? e.message : "Could not load organizations. Try again shortly.";
  }

  return (
    <>
      <PageHeader
        title="Organizations"
        description="Clinics and groups using Medora, with their membership and plan entitlements."
      />
      {result ? <SyntheticBanner source={result.source} /> : null}
      {loadError ? <ErrorState message={loadError} /> : null}

      <div className="banner" role="note">
        <span>
          Organization and entitlement management is <strong>P1 in the PRD</strong> — this page is
          read-only. Membership, plans, seats, and expiry are shown for support and audit purposes
          and cannot be changed here.
        </span>
      </div>

      {result && result.data.length === 0 ? (
        <Card>
          <EmptyState
            title="No organizations"
            description="No organization has been created yet."
          />
        </Card>
      ) : null}

      {result?.data.map((org) => (
        <Card
          key={org.id}
          title={org.name}
          actions={<StatusBadge status={org.status} />}
        >
          <div className="stack">
            <DefinitionList
              items={[
                ["Organization ID", <span key="id" className="mono">{org.id}</span>],
                ["Jurisdiction", org.jurisdiction],
                ["Members", org.memberCount],
                ["Created", fmtDate(org.createdAt)],
              ]}
            />
            <div>
              <h3>Entitlements</h3>
              {org.entitlements.length === 0 ? (
                <p className="muted small" style={{ marginTop: "var(--s-2)" }}>
                  No entitlements recorded for this organization.
                </p>
              ) : (
                <div className="table-wrap" style={{ marginTop: "var(--s-2)" }}>
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Plan</th>
                        <th scope="col">Status</th>
                        <th scope="col">Seats</th>
                        <th scope="col">Expiry</th>
                      </tr>
                    </thead>
                    <tbody>
                      {org.entitlements.map((entitlement) => (
                        <tr key={entitlement.id}>
                          <td>
                            {entitlement.plan}
                            <div className="muted mono">{entitlement.id}</div>
                          </td>
                          <td>
                            <StatusBadge status={entitlement.status} />
                          </td>
                          <td>{entitlement.seats}</td>
                          <td>{fmtDate(entitlement.expiresAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </Card>
      ))}
    </>
  );
}
