import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Card,
  DefinitionList,
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
  StatusBadge,
  SyntheticBanner,
} from "@/components/ui";
import { adminApi, ApiError } from "@/lib/api/client";
import { requireAdmin } from "@/lib/auth/session";
import { fmtBytes, fmtDate, shortHash } from "@/lib/format";
import type { VerificationRequest } from "@/lib/types";
import {
  allowedActions,
  noActionExplanation,
  resultingStatus,
  type DecisionAction,
} from "@/lib/verification-state";
import { decideVerificationAction } from "../actions";

const ACTION_LABELS: Record<DecisionAction, string> = {
  approve: "Approve verification",
  reject: "Reject request",
  expire: "Expire verification",
  revoke: "Revoke verification",
};

const NOTICE_MESSAGES: Record<string, string> = {
  approve: "Verification approved. The clinician is now verified until the expiry date recorded.",
  reject: "Request rejected. The reason has been recorded in the audit log.",
  expire: "Verification expired. The clinician must re-verify before professional features unlock again.",
  revoke: "Verification revoked. This is terminal in the admin console.",
};

export default async function VerificationDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const session = await requireAdmin("admin_verification");
  const { id } = await params;
  const { notice, error: errorParam } = await searchParams;

  let request: VerificationRequest | null = null;
  let source: "api" | "synthetic-demo" = "api";
  let loadError: string | null = null;
  try {
    const result = await adminApi.getVerification(id, session.accessToken);
    request = result.data;
    source = result.source;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    loadError =
      e instanceof ApiError ? e.message : "The verification request could not be loaded. Please retry.";
  }
  if (!loadError && !request) notFound();

  const noticeMessage = notice ? NOTICE_MESSAGES[notice] : undefined;
  const actions = request ? allowedActions(request.status) : [];
  const explanation = request ? noActionExplanation(request.status) : null;
  // Earliest selectable expiry: tomorrow (UTC), matching the future-date rule.
  // Server component: computed per request, never during client render.
  // eslint-disable-next-line react-hooks/purity
  const minExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  return (
    <>
      <PageHeader
        title={request ? request.displayName : "Verification request"}
        description="Review the submitted metadata and record a decision with a reason. Every decision is audit-logged."
        actions={
          <Link href="/verification" className="btn btn-sm">
            Back to queue
          </Link>
        }
      />
      <SyntheticBanner source={source} />
      {noticeMessage ? (
        <div className="banner" role="status">
          <span>{noticeMessage}</span>
        </div>
      ) : null}
      {errorParam ? <ErrorState message={errorParam.slice(0, 300)} /> : null}
      {loadError ? <ErrorState message={loadError} /> : null}

      {request ? (
        <>
          <Card title="Request">
            <DefinitionList
              items={[
                ["Subject", <span key="s" className="mono">{request.subjectId}</span>],
                ["Request ID", <span key="r" className="mono">{request.id}</span>],
                ["Profession", request.profession],
                ["Jurisdiction", request.jurisdiction],
                ["Register", request.registerName ?? "—"],
                [
                  "Register number (masked)",
                  request.registerNumberMasked ? (
                    <span key="n" className="mono">{request.registerNumberMasked}</span>
                  ) : (
                    "—"
                  ),
                ],
                ["Status", <StatusBadge key="st" status={request.status} />],
                ["Submitted", fmtDate(request.submittedAt)],
                ["Reviewed", fmtDate(request.reviewedAt)],
                ["Reviewed by", request.reviewedBy ?? "—"],
                ["Verification expires", fmtDate(request.expiresAt)],
                ["Decision reason", request.decisionReason ?? "—"],
              ]}
            />
          </Card>

          <Card title="Documents (metadata only)">
            <p className="muted small" style={{ marginBottom: "var(--s-4)" }}>
              Document contents are never shown in the admin console. Only the metadata below —
              kind, file name, size, hash and upload time — is available, so the register entry
              must be confirmed against the issuing register before approving.
            </p>
            {request.documents.length === 0 ? (
              <EmptyState
                title="No documents attached"
                description="No document metadata was submitted with this request."
              />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Kind</th>
                      <th scope="col">File name</th>
                      <th scope="col">Size</th>
                      <th scope="col">SHA-256</th>
                      <th scope="col">Uploaded</th>
                    </tr>
                  </thead>
                  <tbody>
                    {request.documents.map((doc) => (
                      <tr key={doc.id}>
                        <td>{doc.kind}</td>
                        <td className="mono">{doc.fileName}</td>
                        <td>{fmtBytes(doc.sizeBytes)}</td>
                        <td className="mono" title={doc.sha256}>
                          {shortHash(doc.sha256)}
                        </td>
                        <td>{fmtDate(doc.uploadedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card title="Decision">
            {actions.length === 0 ? (
              <EmptyState
                title="No decision available"
                description={explanation ?? "No actions are available for this status."}
              />
            ) : (
              <form action={decideVerificationAction.bind(null, request.id)} className="stack">
                <fieldset className="field" style={{ border: "none", margin: 0, padding: 0 }}>
                  <legend style={{ fontSize: 14, fontWeight: 600, marginBottom: "var(--s-2)" }}>
                    Action
                  </legend>
                  <div className="stack" style={{ gap: "var(--s-2)" }}>
                    {actions.map((action, i) => (
                      <label
                        key={action}
                        className="row-between"
                        style={{
                          border: "1px solid var(--border)",
                          borderRadius: "var(--r-md)",
                          padding: "var(--s-3)",
                          cursor: "pointer",
                          minHeight: 48,
                        }}
                      >
                        <span style={{ display: "flex", gap: "var(--s-3)", alignItems: "center" }}>
                          <input
                            type="radio"
                            name="action"
                            value={action}
                            required
                            defaultChecked={i === 0}
                            style={{ width: "auto", minHeight: "auto" }}
                          />
                          <span>{ACTION_LABELS[action]}</span>
                        </span>
                        <StatusBadge status={resultingStatus(action)} />
                      </label>
                    ))}
                  </div>
                </fieldset>

                {actions.includes("approve") ? (
                  <Field label="Verification expiry date (required when approving)" htmlFor="expiresAt">
                    <input id="expiresAt" name="expiresAt" type="date" min={minExpiry} />
                    <span className="muted tiny">
                      Leave empty unless approving — an expiry date with any other action is
                      rejected.
                    </span>
                  </Field>
                ) : null}

                <Field label="Reason (required, recorded in the audit log)" htmlFor="reason">
                  <textarea
                    id="reason"
                    name="reason"
                    required
                    minLength={3}
                    maxLength={1000}
                    placeholder="What did you check, and why this decision? No patient information."
                  />
                </Field>

                <div className="actions" style={{ marginTop: 0 }}>
                  <button type="submit" className="btn btn-primary">
                    Record decision
                  </button>
                </div>
              </form>
            )}
          </Card>
        </>
      ) : null}
    </>
  );
}
