import Link from "next/link";
import {
  Card,
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
  StatusBadge,
  SyntheticBanner,
} from "@/components/ui";
import { adminApi, ApiError } from "@/lib/api/client";
import { requireAdmin } from "@/lib/auth/session";
import { fmtDate } from "@/lib/format";
import type { AuditEvent, Sourced } from "@/lib/types";

const PAGE_SIZE = 25;
const OUTCOMES = ["success", "denied", "failure"] as const;
type Outcome = (typeof OUTCOMES)[number];

interface AuditPageData {
  items: AuditEvent[];
  total: number;
  page: number;
  pageSize: number;
}

function parsePage(raw: string | undefined): number {
  const page = Number.parseInt(raw ?? "", 10);
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

function auditHref(filters: { search?: string; action?: string; outcome?: string }, page: number): string {
  const params = new URLSearchParams();
  if (filters.search) params.set("search", filters.search);
  if (filters.action) params.set("action", filters.action);
  if (filters.outcome) params.set("outcome", filters.outcome);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/audit?${query}` : "/audit";
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string; action?: string; outcome?: string; page?: string }>;
}) {
  const session = await requireAdmin("audit");
  const params = await searchParams;

  const search = params.search?.trim() || undefined;
  const action = params.action?.trim() || undefined;
  const outcome: Outcome | undefined = OUTCOMES.includes(params.outcome as Outcome)
    ? (params.outcome as Outcome)
    : undefined;
  const page = parsePage(params.page);
  const filters = { search, action, outcome };
  const hasFilters = Boolean(search || action || outcome);

  let result: Sourced<AuditPageData> | null = null;
  let loadError: string | null = null;
  try {
    result = await adminApi.listAudit(
      { search, action, outcome, page, pageSize: PAGE_SIZE },
      session.accessToken,
    );
  } catch (e) {
    loadError =
      e instanceof ApiError ? e.message : "Could not load the audit log. Try again shortly.";
  }

  const data = result?.data;
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const firstShown = data && data.items.length > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const lastShown = data ? firstShown + data.items.length - (data.items.length > 0 ? 1 : 0) : 0;

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Who did what in the admin console and backend, with the reason recorded for each privileged action."
      />
      {result ? <SyntheticBanner source={result.source} /> : null}

      <div className="banner" role="note">
        <span>
          <strong>No PHI in the audit log.</strong> Entries carry actor, action, entity identifiers,
          outcome, and reason only — never patient records, record contents, or other protected
          health information. Do not paste PHI into reason fields.
        </span>
      </div>

      <Card title="Search">
        <form method="get" action="/audit" className="toolbar">
          <Field label="Search" htmlFor="auditSearch">
            <input
              id="auditSearch"
              name="search"
              type="search"
              defaultValue={search ?? ""}
              placeholder="Actor, entity, reason, request ID…"
            />
          </Field>
          <Field label="Action" htmlFor="auditAction">
            <input
              id="auditAction"
              name="action"
              type="text"
              defaultValue={action ?? ""}
              placeholder="e.g. model.revoked"
            />
          </Field>
          <Field label="Outcome" htmlFor="auditOutcome">
            <select id="auditOutcome" name="outcome" defaultValue={outcome ?? ""}>
              <option value="">All outcomes</option>
              {OUTCOMES.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </Field>
          <button type="submit" className="btn btn-primary">
            Search
          </button>
          {hasFilters ? (
            <Link className="btn" href="/audit">
              Clear filters
            </Link>
          ) : null}
        </form>
      </Card>

      {loadError ? <ErrorState message={loadError} /> : null}

      {data ? (
        <Card title="Events">
          {data.items.length === 0 ? (
            <EmptyState
              title={hasFilters ? "No matching audit events" : "No audit events"}
              description={
                hasFilters
                  ? "No event matches these filters. Clear or widen the search."
                  : "No audited action has been recorded yet."
              }
            />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">Actor</th>
                    <th scope="col">Role</th>
                    <th scope="col">Action</th>
                    <th scope="col">Entity</th>
                    <th scope="col">Outcome</th>
                    <th scope="col">Reason</th>
                    <th scope="col">Request ID</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((event) => (
                    <tr key={event.id}>
                      <td>{fmtDate(event.occurredAt)}</td>
                      <td>
                        <span className="mono">{event.actorId}</span>
                      </td>
                      <td>{event.actorRole}</td>
                      <td>
                        <span className="mono">{event.action}</span>
                      </td>
                      <td>
                        {event.entityType}
                        <div className="muted mono">{event.entityId}</div>
                      </td>
                      <td>
                        <StatusBadge status={event.outcome} />
                      </td>
                      <td>{event.reason ?? "—"}</td>
                      <td>
                        {event.requestId ? (
                          <span className="mono">{event.requestId}</span>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="row-between" style={{ marginTop: "var(--s-4)" }}>
            <p className="muted small" role="status">
              {data.total === 0
                ? "0 events"
                : data.items.length === 0
                  ? `No events on this page · ${data.total} events total · page ${data.page} of ${totalPages}`
                  : `Showing ${firstShown}–${lastShown} of ${data.total} events · page ${data.page} of ${totalPages}`}
            </p>
            <div className="actions" style={{ marginTop: 0 }}>
              {data.page > 1 ? (
                <Link className="btn btn-sm" href={auditHref(filters, data.page - 1)}>
                  Previous
                </Link>
              ) : (
                <span className="btn btn-sm muted" aria-disabled="true">
                  Previous
                </span>
              )}
              {data.page < totalPages ? (
                <Link className="btn btn-sm" href={auditHref(filters, data.page + 1)}>
                  Next
                </Link>
              ) : (
                <span className="btn btn-sm muted" aria-disabled="true">
                  Next
                </span>
              )}
            </div>
          </div>
        </Card>
      ) : null}
    </>
  );
}
