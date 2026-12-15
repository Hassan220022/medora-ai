import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  StatusBadge,
  SyntheticBanner,
} from "@/components/ui";
import { adminApi, ApiError } from "@/lib/api/client";
import { requireAdmin } from "@/lib/auth/session";
import { fmtDate } from "@/lib/format";
import type { DeletionRequest } from "@/lib/types";
import { DELETION_ALLOWED, type DeletionAction } from "@/lib/deletion-state";
import { actOnDeletionAction } from "./actions";



const ACTION_LABELS: Record<DeletionAction, string> = {
  start: "Start",
  complete: "Complete",
  reject: "Reject",
  legal_hold: "Legal hold",
};

const NOTICE_MESSAGES: Record<string, string> = {
  start: "Deletion started (or legal hold released). The request is now in progress.",
  complete: "Deletion marked completed. The note has been recorded in the audit log.",
  reject: "Deletion request rejected. The note has been recorded in the audit log.",
  legal_hold: "Legal hold applied. Deletion is paused until the hold is released.",
};

function isOverdue(request: DeletionRequest): boolean {
  return (
    DELETION_ALLOWED[request.status].length > 0 &&
    request.dueAt !== undefined &&
    new Date(request.dueAt).getTime() < Date.now()
  );
}

export default async function DeletionRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const session = await requireAdmin("admin_verification");
  const { notice, error: errorParam } = await searchParams;

  let requests: DeletionRequest[] = [];
  let source: "api" | "synthetic-demo" = "api";
  let error: string | null = null;
  try {
    const result = await adminApi.listDeletions(session.accessToken);
    requests = result.data;
    source = result.source;
  } catch (e) {
    error =
      e instanceof ApiError ? e.message : "Deletion requests could not be loaded. Please retry.";
  }

  // Actionable requests first (oldest first), terminal ones last.
  const sorted = [...requests].sort((a, b) => {
    const aTerminal = DELETION_ALLOWED[a.status].length === 0;
    const bTerminal = DELETION_ALLOWED[b.status].length === 0;
    if (aTerminal !== bTerminal) return aTerminal ? 1 : -1;
    return a.requestedAt.localeCompare(b.requestedAt);
  });
  const noticeMessage = notice ? NOTICE_MESSAGES[notice] : undefined;

  return (
    <>
      <PageHeader
        title="Deletion requests"
        description="Account and data deletion requests. Every action requires a note and is audit-logged."
      />
      <SyntheticBanner source={source} />
      {noticeMessage ? (
        <div className="banner" role="status">
          <span>{noticeMessage}</span>
        </div>
      ) : null}
      {errorParam ? <ErrorState message={errorParam.slice(0, 300)} /> : null}
      {error ? <ErrorState message={error} /> : null}

      <Card title="How statuses work">
        <div className="stack" style={{ gap: "var(--s-2)" }}>
          <p className="small">
            <strong>Legal hold</strong> pauses deletion: while a request is on hold it cannot be
            completed or rejected. Release the hold with <em>Start</em> to resume, recording why
            the hold no longer applies.
          </p>
          <p className="small">
            <strong>Completed</strong> and <strong>rejected</strong> are terminal — no further
            action can be taken in admin. Complete a request only after the data in scope has
            actually been deleted; completing here records the outcome, it does not delete data
            by itself.
          </p>
        </div>
      </Card>

      <Card title="Requests">
        {error ? (
          <EmptyState title="Requests unavailable" description="Fix the error above and reload." />
        ) : sorted.length === 0 ? (
          <EmptyState
            title="No deletion requests"
            description="New deletion requests will appear here, oldest first."
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Request</th>
                  <th scope="col">Subject</th>
                  <th scope="col">Scope</th>
                  <th scope="col">Status</th>
                  <th scope="col">Requested</th>
                  <th scope="col">Due</th>
                  <th scope="col">Handled by</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => {
                  const allowed = DELETION_ALLOWED[r.status];
                  return (
                    <tr key={r.id}>
                      <td className="mono">{r.id}</td>
                      <td className="mono">{r.subjectId}</td>
                      <td>{r.scope.replaceAll("_", " ")}</td>
                      <td>
                        <StatusBadge status={r.status} />
                        {isOverdue(r) ? (
                          <>
                            {" "}
                            <Badge tone="danger">overdue</Badge>
                          </>
                        ) : null}
                        {r.note ? <div className="muted small">{r.note}</div> : null}
                      </td>
                      <td>{fmtDate(r.requestedAt)}</td>
                      <td>{fmtDate(r.dueAt)}</td>
                      <td>{r.handledBy ?? "—"}</td>
                      <td>
                        {allowed.length === 0 ? (
                          <span className="muted small">
                            {r.status === "completed"
                              ? `Completed ${fmtDate(r.completedAt)}`
                              : "Terminal — no action available"}
                          </span>
                        ) : (
                          <form
                            action={actOnDeletionAction.bind(null, r.id)}
                            className="stack"
                            style={{ gap: "var(--s-2)", minWidth: 220 }}
                          >
                            <select
                              name="action"
                              required
                              aria-label={`Action for deletion request ${r.id}`}
                              defaultValue={allowed[0]}
                            >
                              {allowed.map((action) => (
                                <option key={action} value={action}>
                                  {r.status === "legal_hold" && action === "start"
                                    ? "Release hold / resume"
                                    : ACTION_LABELS[action]}
                                </option>
                              ))}
                            </select>
                            <input
                              name="note"
                              type="text"
                              required
                              minLength={3}
                              maxLength={1000}
                              placeholder="Note (required, audit-logged)"
                              aria-label={`Note for deletion request ${r.id}`}
                            />
                            <button type="submit" className="btn btn-sm btn-primary">
                              Apply
                            </button>
                          </form>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
