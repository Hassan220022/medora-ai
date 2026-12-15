import type { Metadata } from "next";
import Link from "next/link";
import { POLICY_VERSION } from "@medora/medical-policy";
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  StatCard,
  StatusBadge,
  SyntheticBanner,
} from "@/components/ui";
import { adminApi, ApiError } from "@/lib/api/client";
import { requireAdmin } from "@/lib/auth/session";
import { fmtBytes, fmtDate, shortHash } from "@/lib/format";
import type { Sourced, DashboardSummary } from "@/lib/types";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

/**
 * Admin dashboard. Counts and highlights come only from the backend API
 * (or clearly banner-labeled synthetic demo data in local development).
 * Minimal metadata only — no patient records, no PHI, no invented stats.
 */
export default async function DashboardPage() {
  const session = await requireAdmin();

  let result: Sourced<DashboardSummary>;
  try {
    result = await adminApi.dashboard(session.accessToken);
  } catch (error) {
    const detail =
      error instanceof ApiError
        ? `${error.message} (code: ${error.code}${error.requestId ? `, request: ${error.requestId}` : ""})`
        : "The dashboard could not be loaded.";
    return (
      <>
        <PageHeader
          title="Dashboard"
          description="Operational overview for Medora AI administration. Minimal metadata only — no patient records."
        />
        <ErrorState message={detail} />
        <p className="small muted">
          Check that the backend API is configured and reachable, then reload. See{" "}
          <Link href="/settings">Settings</Link> for the current configuration status.
        </p>
      </>
    );
  }

  const { data, source } = result;

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Operational overview for Medora AI administration. Minimal metadata only — no patient records."
        actions={<Badge tone="accent">Policy {POLICY_VERSION}</Badge>}
      />
      <SyntheticBanner source={source} />

      <div className="grid-stats">
        <StatCard
          label="Pending verifications"
          value={data.pendingVerifications}
          href="/verification"
          hint="Professionals awaiting review"
        />
        <StatCard
          label="Verified professionals"
          value={data.verifiedProfessionals}
          href="/verification"
          hint="Currently verified"
        />
        <StatCard
          label="Pending deletion requests"
          value={data.pendingDeletions}
          href="/deletion-requests"
          hint="Awaiting handling"
        />
        <StatCard
          label="Active organizations"
          value={data.activeOrganizations}
          href="/organizations"
          hint="With active status"
        />
      </div>

      <Card
        title="Model releases"
        actions={
          <Link className="btn btn-sm" href="/models">
            All releases
          </Link>
        }
      >
        {data.modelReleases.length === 0 ? (
          <EmptyState
            title="No model releases"
            description="No model releases have been registered yet."
          />
        ) : (
          <div className="stack">
            {data.modelReleases.map((release) => (
              <div key={release.id} className="stack">
                <div className="row-between">
                  <div>
                    <Link href={`/models/${encodeURIComponent(release.id)}`}>
                      <strong>{release.revision}</strong>
                    </Link>{" "}
                    <span className="muted small">{release.modelId}</span>
                  </div>
                  <StatusBadge status={release.status} />
                </div>
                <div
                  className="progress"
                  role="progressbar"
                  aria-valuenow={release.rolloutPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`Rollout for ${release.revision}`}
                >
                  <div style={{ width: `${release.rolloutPercent}%` }} />
                </div>
                <p className="small muted">
                  Rollout {release.rolloutPercent}% · Policy {release.policyVersion} · Runtime{" "}
                  {release.runtimeMinVersion}+ · {fmtBytes(release.downloadBytes)} · SHA-256{" "}
                  <span className="mono">{shortHash(release.sha256)}</span>
                  {release.releasedAt ? ` · Released ${fmtDate(release.releasedAt)}` : ""}
                </p>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card
        title="Recent audit highlights"
        actions={
          <Link className="btn btn-sm" href="/audit">
            Full audit log
          </Link>
        }
      >
        {data.recentAudit.length === 0 ? (
          <EmptyState
            title="No audit events yet"
            description="Administrative actions will appear here once recorded."
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Actor</th>
                  <th scope="col">Action</th>
                  <th scope="col">Entity</th>
                  <th scope="col">Outcome</th>
                </tr>
              </thead>
              <tbody>
                {data.recentAudit.map((event) => (
                  <tr key={event.id}>
                    <td>{fmtDate(event.occurredAt)}</td>
                    <td>
                      {event.actorId}
                      <div className="muted tiny">{event.actorRole}</div>
                    </td>
                    <td className="mono">{event.action}</td>
                    <td>
                      {event.entityType}
                      <div className="muted tiny mono">{event.entityId}</div>
                    </td>
                    <td>
                      <StatusBadge status={event.outcome} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="small muted">
        This console shows minimal operational metadata only. It never displays patient records,
        health data, or document contents.
      </p>
    </>
  );
}
