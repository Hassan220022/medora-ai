import Link from "next/link";
import { Card, EmptyState, ErrorState, PageHeader, StatusBadge, SyntheticBanner } from "@/components/ui";
import { adminApi, ApiError } from "@/lib/api/client";
import { requireAdmin } from "@/lib/auth/session";
import { fmtDate } from "@/lib/format";
import type { VerificationRequest, VerificationStatus } from "@/lib/types";

const FILTERS: readonly ("all" | VerificationStatus)[] = [
  "all",
  "pending",
  "verified",
  "rejected",
  "expired",
  "revoked",
];

function isFilter(value: string | undefined): value is "all" | VerificationStatus {
  return value !== undefined && (FILTERS as readonly string[]).includes(value);
}

export default async function VerificationQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const session = await requireAdmin("admin_verification");
  const { status: rawStatus } = await searchParams;
  const filter = isFilter(rawStatus) ? rawStatus : "all";
  const invalidFilter = rawStatus !== undefined && !isFilter(rawStatus);

  let requests: VerificationRequest[] = [];
  let source: "api" | "synthetic-demo" = "api";
  let error: string | null = null;
  try {
    const result = await adminApi.listVerifications(session.accessToken);
    requests = result.data;
    source = result.source;
  } catch (e) {
    error =
      e instanceof ApiError
        ? e.message
        : "The verification queue could not be loaded. Please retry.";
  }

  const counts = new Map<VerificationStatus, number>();
  for (const r of requests) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);

  const visible = (filter === "all" ? [...requests] : requests.filter((r) => r.status === filter))
    // Pending queue is worked oldest-first; other views show newest first.
    .sort((a, b) =>
      filter === "pending"
        ? a.submittedAt.localeCompare(b.submittedAt)
        : b.submittedAt.localeCompare(a.submittedAt),
    );

  return (
    <>
      <PageHeader
        title="Verification queue"
        description="Professional verification requests. Minimal metadata only — document contents are never shown in admin."
      />
      <SyntheticBanner source={source} />
      {invalidFilter ? (
        <ErrorState message={`Unknown status filter "${rawStatus}". Showing all requests.`} />
      ) : null}
      {error ? <ErrorState message={error} /> : null}

      <nav className="toolbar" aria-label="Filter by status">
        {FILTERS.map((f) => {
          const count = f === "all" ? requests.length : (counts.get(f) ?? 0);
          const active = f === filter;
          return (
            <Link
              key={f}
              href={f === "all" ? "/verification" : `/verification?status=${f}`}
              className={`btn btn-sm${active ? " btn-primary" : ""}`}
              aria-current={active ? "page" : undefined}
            >
              {f === "all" ? "All" : f.replaceAll("_", " ")} ({count})
            </Link>
          );
        })}
      </nav>

      <Card title={filter === "all" ? "All requests" : `${filter.replaceAll("_", " ")} requests`}>
        {error ? (
          <EmptyState title="Queue unavailable" description="Fix the error above and reload." />
        ) : visible.length === 0 ? (
          <EmptyState
            title={filter === "pending" ? "No pending requests" : "No requests with this status"}
            description={
              filter === "pending"
                ? "The queue is clear. New submissions will appear here, oldest first."
                : "Try another status filter."
            }
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Clinician</th>
                  <th scope="col">Profession</th>
                  <th scope="col">Jurisdiction</th>
                  <th scope="col">Status</th>
                  <th scope="col">Submitted</th>
                  <th scope="col">Expires</th>
                  <th scope="col">
                    <span className="muted">Detail</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <div>{r.displayName}</div>
                      <div className="mono muted">{r.subjectId}</div>
                    </td>
                    <td>{r.profession}</td>
                    <td>{r.jurisdiction}</td>
                    <td>
                      <StatusBadge status={r.status} />
                    </td>
                    <td>{fmtDate(r.submittedAt)}</td>
                    <td>{fmtDate(r.expiresAt)}</td>
                    <td>
                      <Link href={`/verification/${encodeURIComponent(r.id)}`} className="btn btn-sm">
                        {r.status === "pending" ? "Review" : "View"}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
